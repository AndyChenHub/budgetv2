import { expect, type Page } from "@playwright/test";

export class BudgetAppPage {
  readonly page: Page;
  readonly consoleErrors: string[] = [];
  readonly pageErrors: string[] = [];

  constructor(page: Page) {
    this.page = page;
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        const text = msg.text();
        // Ignore benign React Native Web dev favicon/deprecation noise.
        if (text.includes("favicon.ico")) return;
        this.consoleErrors.push(text);
      }
    });
    page.on("pageerror", (err) => {
      this.pageErrors.push(err.message);
    });
  }

  async openApp() {
    await this.page.goto("/", { waitUntil: "domcontentloaded" });
    // Wait until either the To Sort triage deck or the Home tab bar settles.
    const triageSkip = this.page
      .getByRole("button", {
        name: /skip sorting and open home|done and open home/i,
      })
      .first();
    const settingsTab = this.page.getByRole("tab", { name: /settings/i });
    await expect(triageSkip.or(settingsTab)).toBeVisible({ timeout: 20_000 });
  }

  async dismissTriageIfVisible() {
    const settingsTab = this.page.getByRole("tab", { name: /settings/i });
    if (await settingsTab.isVisible().catch(() => false)) return;
    const skipBtn = this.page
      .getByRole("button", {
        name: /skip sorting and open home|done and open home/i,
      })
      .first();
    if (await skipBtn.isVisible().catch(() => false)) {
      await skipBtn.click();
    }
    await expect(settingsTab).toBeVisible({ timeout: 15_000 });
  }

  async dismissWalletPromptIfVisible() {
    const notNow = this.page.getByRole("button", {
      name: /not now|maybe later|skip|close/i,
    });
    if (await notNow.first().isVisible({ timeout: 900 }).catch(() => false)) {
      await notNow.first().click();
    }
  }

  async gotoSettings() {
    await this.dismissTriageIfVisible();
    await this.dismissWalletPromptIfVisible();
    await this.page.getByRole("tab", { name: /settings/i }).click();
    await expect(
      this.page.getByRole("button", { name: /import bank statement/i }),
    ).toBeVisible();
  }

  async openBankStatementImport() {
    await this.gotoSettings();
    await this.page
      .getByRole("button", { name: /import bank statement/i })
      .click();
    await expect(
      this.page.getByRole("button", { name: /choose bank statement file/i }),
    ).toBeVisible();
  }

  async uploadVirtualFile(name: string, mimeType: string, content: string | Buffer) {
    const buffer = typeof content === "string" ? Buffer.from(content, "utf8") : content;
    const [chooser] = await Promise.all([
      this.page.waitForEvent("filechooser"),
      this.page
        .getByRole("button", { name: /choose bank statement file/i })
        .click(),
    ]);
    await chooser.setFiles({ name, mimeType, buffer });
  }

  async pasteStatementText(text: string) {
    const toggle = this.page.getByRole("button", {
      name: /paste statement text instead/i,
    });
    const input = this.page.getByLabel("Statement text input");
    if (!(await input.isVisible().catch(() => false))) {
      await toggle.click();
      await expect(input).toBeVisible();
    }
    await input.fill(text);
    await this.page
      .getByRole("button", { name: /process pasted statement text/i })
      .click();
  }

  async dumpBrowserStorageText(): Promise<string> {
    return this.page.evaluate(() => {
      const parts: string[] = [];
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const k = window.localStorage.key(i);
        if (k) parts.push(`${k}=${window.localStorage.getItem(k) ?? ""}`);
      }
      for (let i = 0; i < window.sessionStorage.length; i += 1) {
        const k = window.sessionStorage.key(i);
        if (k) parts.push(`${k}=${window.sessionStorage.getItem(k) ?? ""}`);
      }
      return parts.join("\n");
    });
  }

  assertNoRuntimeErrors() {
    expect(this.pageErrors, `Uncaught page errors: ${this.pageErrors.join("; ")}`).toEqual([]);
    expect(
      this.consoleErrors,
      `Console errors: ${this.consoleErrors.join("; ")}`,
    ).toEqual([]);
  }
}
