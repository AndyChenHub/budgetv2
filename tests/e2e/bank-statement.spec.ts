import { expect, test } from "@playwright/test";
import { BudgetAppPage } from "./pages/BudgetAppPage";

test.describe("Bank statement import E2E", () => {
  test("uploads CSV, preserves statement date without fake 11:00 time, clears storage, and hands off to To Sort", async ({
    page,
  }) => {
    const app = new BudgetAppPage(page);
    await app.openApp();
    await app.openBankStatementImport();

    const csv = [
      "Account Name: Private Sentinel Account 99998888",
      "Date,Description,Debit,Credit,Balance",
      "01/11/2026,Opening Balance,,,1000.00",
      "18/11/2026,ORCHARD BAKERY SYDNEY,14.50,,985.50",
      "19/11/2026,STORE CREDIT VOUCHER,,9.25,994.75",
      "30/11/2026,Closing Balance,,,994.75",
    ].join("\n");

    await app.uploadVirtualFile("private-99998888.csv", "text/csv", csv);

    await expect(
      page.getByText(/temporary app copy removed/i),
    ).toBeVisible();
    await expect(page.getByText("Orchard Bakery Sydney")).toBeVisible();
    await expect(page.getByText("Store Credit Voucher")).toBeVisible();
    await expect(page.getByText("Nov 18")).toBeVisible();
    await expect(page.getByText("+$9.25")).toBeVisible();
    // Filename & account banner must never appear in the review screen.
    await expect(page.getByText("private-99998888")).toHaveCount(0);
    await expect(page.getByText("99998888")).toHaveCount(0);

    await page
      .getByRole("button", { name: /add 2 transactions to to sort/i })
      .click();

    await expect(page.getByText("2 ready to categorise")).toBeVisible();
    const storageAfterImport = await app.dumpBrowserStorageText();
    expect(storageAfterImport).not.toContain("99998888");
    expect(storageAfterImport).not.toContain("ORCHARD BAKERY SYDNEY");
    expect(storageAfterImport).not.toContain("Opening Balance");

    // Jump straight into To Sort deck, verify count rose from 3 -> 5, and ensure no fake 11:00 time appears.
    await page
      .getByRole("button", { name: /categorise imported transactions in to sort/i })
      .click();
    await expect(page.getByText(/sort \(1 of 5\)/i)).toBeVisible();
    const deckText = await page.locator("body").innerText();
    expect(deckText).not.toContain("11:00");
    // Categorise top pending card to verify sorting loop remains responsive.
    await page.getByRole("button", { name: /approve as/i }).click();
    await expect(page.getByText(/sort \(2 of 5\)/i)).toBeVisible();

    app.assertNoRuntimeErrors();
  });

  test("blocks exact duplicates on re-upload, preserves a 2nd identical same-day purchase, and flags ±3d settlement match", async ({
    page,
  }) => {
    const app = new BudgetAppPage(page);
    await app.openApp();
    await app.openBankStatementImport();

    const initialCsv = [
      "Date,Description,Amount",
      "12/10/2026,Station Espresso,-4.80",
      "14/10/2026,Freshgrocer,-52.30",
    ].join("\n");
    await app.uploadVirtualFile("first.csv", "text/csv", initialCsv);
    await page
      .getByRole("button", { name: /add 2 transactions to to sort/i })
      .click();
    await expect(page.getByText("2 ready to categorise")).toBeVisible();

    // Import overlapping statement: #1 coffee (exact), #2 coffee (new!), freshgrocer +2d (possible).
    await page
      .getByRole("button", { name: /import another bank statement/i })
      .click();
    const overlapCsv = [
      "Date,Description,Amount",
      "12/10/2026,STATION ESPRESSO,-4.80",
      "12/10/2026,STATION ESPRESSO,-4.80",
      "16/10/2026,VISA PURCHASE FRESHGROCER 4412 NSW AU,-52.30",
    ].join("\n");
    await app.uploadVirtualFile("overlap.csv", "text/csv", overlapCsv);

    await expect(page.getByText(/already saved/i)).toBeVisible();
    await expect(page.getByText(/likely card settlement/i)).toBeVisible();
    // Only the 2nd genuine coffee is pre-selected.
    await page
      .getByRole("button", { name: /add 1 transaction to to sort/i })
      .click();
    await expect(page.getByText("1 ready to categorise")).toBeVisible();
    await expect(page.getByText(/1 duplicate entry was skipped/i)).toBeVisible();

    // Third upload of the two coffees shows 0 selected and button disabled.
    await page
      .getByRole("button", { name: /import another bank statement/i })
      .click();
    await app.uploadVirtualFile(
      "third.csv",
      "text/csv",
      [
        "Date,Description,Amount",
        "12/10/2026,STATION ESPRESSO,-4.80",
        "12/10/2026,STATION ESPRESSO,-4.80",
      ].join("\n"),
    );
    const disabledBtn = page.getByRole("button", {
      name: /no transactions selected/i,
    });
    await expect(disabledBtn).toBeVisible();
    await expect(disabledBtn).toBeDisabled();

    app.assertNoRuntimeErrors();
  });

  test("handles OFX file masking account ID, QIF file, and pasted free-text statement", async ({
    page,
  }) => {
    const app = new BudgetAppPage(page);
    await app.openApp();
    await app.openBankStatementImport();

    const ofx = `OFXHEADER:100
<OFX><BANKMSGSRSV1><ACCTID>06200077775678<BANKTRANLIST>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261117<TRNAMT>-31.80<NAME>BREAD &amp; BUTTER
</BANKTRANLIST></OFX>`;
    await app.uploadVirtualFile("export.ofx", "application/x-ofx", ofx);
    await expect(page.getByText("Bread & Butter")).toBeVisible();
    await expect(page.getByText("$31.80", { exact: true })).toBeVisible();
    await expect(page.getByText("06200077775678")).toHaveCount(0);

    // Replace with QIF
    await page.getByRole("button", { name: /choose a different file/i }).click();
    await expect(page.getByText("Bread & Butter")).toHaveCount(0);
    const qif = "!Type:CCard\nD 1/15'26\nT-19.99\nPCloud Music Plan\n^\n";
    await app.uploadVirtualFile("card.qif", "application/qif", qif);
    await expect(page.getByText("Cloud Music Plan")).toBeVisible();
    await expect(page.getByText("Jan 15")).toBeVisible();

    // Replace with pasted statement text (Dec -> Jan rollover)
    await page.getByRole("button", { name: /choose a different file/i }).click();
    await app.pasteStatementText(
      [
        "Statement Period: 20 Dec 2025 - 19 Jan 2026",
        "Date\tDescription\tDebit\tCredit\tBalance",
        "20 Dec\tOpening Balance\t500.00 CR",
        "29 Dec\tHARBOUR BOOKSHOP\t35.00\t465.00 CR",
      ].join("\n"),
    );
    await expect(page.getByText("Harbour Bookshop")).toBeVisible();
    await expect(page.getByText("Dec 29, 2025")).toBeVisible();

    app.assertNoRuntimeErrors();
  });

  test("toggles ambiguous DD/MM vs MM/DD, global expense/credit flip, and single-row flip", async ({
    page,
  }) => {
    const app = new BudgetAppPage(page);
    await app.openApp();
    await app.openBankStatementImport();

    await app.uploadVirtualFile(
      "ambiguous.csv",
      "text/csv",
      "Date,Description,Amount\n04/05/2026,Corner Florist,-25.00",
    );
    await expect(page.getByText("Confirm date format")).toBeVisible();
    await expect(page.getByText("May 4")).toBeVisible();

    await page.getByRole("tab", { name: "MM/DD" }).click();
    await expect(page.getByText("Apr 5")).toBeVisible();

    // Flip single row to credit by tapping its amount button.
    await page.getByRole("button", { name: /expense \$25\.00/i }).click();
    await expect(page.getByText("+$25.00", { exact: true })).toBeVisible();

    // Open Adjust parsing & flip globally (confirm discard of prior manual row flip).
    await page
      .getByRole("button", { name: /adjust parsing and account label/i })
      .click();
    page.once("dialog", (d) => void d.accept());
    await page.getByRole("switch", { name: /flip expenses and credits/i }).click();
    await expect(page.getByText("+$25.00", { exact: true })).toBeVisible();

    app.assertNoRuntimeErrors();
  });

  test("guards against concurrent double-click submit without duplicating rows", async ({
    page,
  }) => {
    const app = new BudgetAppPage(page);
    await app.openApp();
    await app.openBankStatementImport();

    await app.pasteStatementText(
      "Date,Description,Amount\n2026-11-11,Double Click Cafe,-7.50",
    );
    const submitBtn = page.getByRole("button", {
      name: /add 1 transaction to to sort/i,
    });
    // Fire two synchronous same-frame DOM clicks to race React's importingRef guard.
    await submitBtn.evaluate((el) => {
      (el as HTMLButtonElement).click();
      (el as HTMLButtonElement).click();
    });
    await expect(page.getByText("1 ready to categorise")).toBeVisible();

    // Verify re-pasting marks it already saved (exact count = 1, zero duplicate inserted).
    await page
      .getByRole("button", { name: /import another bank statement/i })
      .click();
    await app.pasteStatementText(
      "Date,Description,Amount\n2026-11-11,Double Click Cafe,-7.50",
    );
    await expect(page.getByText(/already saved/i)).toBeVisible();
    await expect(
      page.getByRole("button", { name: /no transactions selected/i }),
    ).toBeDisabled();

    app.assertNoRuntimeErrors();
  });

  test("rejects unsupported spreadsheet, empty CSV, and fake PDF with clear inline errors", async ({
    page,
  }) => {
    const app = new BudgetAppPage(page);
    await app.openApp();
    await app.openBankStatementImport();

    await app.uploadVirtualFile(
      "sheet.xlsx",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "fake",
    );
    await expect(page.getByRole("alert")).toContainText(/CSV or PDF/i);

    await app.uploadVirtualFile("empty.csv", "text/csv", "");
    await expect(page.getByRole("alert")).toContainText(/empty/i);

    await app.uploadVirtualFile("fake.pdf", "application/pdf", "<html>not pdf</html>");
    await expect(page.getByRole("alert")).toContainText(/valid PDF/i);

    // Real PDF header in Demo mode returns clear sign-in explanation without crashing.
    await app.uploadVirtualFile("real.pdf", "application/pdf", "%PDF-1.7\nbody");
    await expect(page.getByRole("alert")).toContainText(/signed-in account/i);

    app.assertNoRuntimeErrors();
  });

  test("keeps imported inbox items private across Demo household member profiles", async ({
    page,
  }) => {
    const app = new BudgetAppPage(page);
    await app.openApp();
    await app.openBankStatementImport();

    await app.pasteStatementText(
      "Date,Description,Amount\n2026-11-05,Private Gift Shop,-88.00",
    );
    await page
      .getByRole("button", { name: /add 1 transaction to to sort/i })
      .click();
    await expect(page.getByText("1 ready to categorise")).toBeVisible();

    // Return to Settings and switch from default profile (Annie) to Andrew.
    await page.getByRole("button", { name: "Done" }).click();
    await page.getByRole("radio", { name: "Andrew" }).click();

    // Andrew importing the same row must NOT see Annie's private inbox row as a duplicate.
    await page
      .getByRole("button", { name: /import bank statement/i })
      .click();
    await app.pasteStatementText(
      "Date,Description,Amount\n2026-11-05,Private Gift Shop,-88.00",
    );
    await expect(page.getByText(/already saved/i)).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: /add 1 transaction to to sort/i }),
    ).toBeEnabled();

    app.assertNoRuntimeErrors();
  });

  test("wipes ephemeral statement contents cleanly from DOM and storage when Cancel is confirmed", async ({
    page,
  }) => {
    const app = new BudgetAppPage(page);
    await app.openApp();
    await app.openBankStatementImport();

    await app.pasteStatementText(
      "Date,Description,Amount\n2026-11-09,SECRET DISCARD MERCHANT 7741,-19.00",
    );
    await expect(page.getByText("Secret Discard Merchant 7741")).toBeVisible();

    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: /cancel import/i }).click();

    await expect(
      page.getByRole("button", { name: /import bank statement/i }),
    ).toBeVisible();
    expect(await page.locator("body").innerText()).not.toContain("7741");
    expect(await app.dumpBrowserStorageText()).not.toContain("7741");

    app.assertNoRuntimeErrors();
  });
});
