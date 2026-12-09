import { describe, expect, it } from "vitest";
import {
  buildStatementDedupeInput,
  canonicalizeStatementMerchant,
  classifyStatementDuplicates,
  defaultDateOrderForCurrency,
  parseBankStatementText,
  parseStatementAmountToken,
  type ExistingTransactionForDedupe,
} from "../index";

describe("parseStatementAmountToken", () => {
  it("parses standard, accounting, trailing-minus, Unicode-minus, European, and DR/CR tokens into exact integer cents", () => {
    expect(parseStatementAmountToken("$14.50")).toMatchObject({
      absCents: 1450,
      sign: 1,
      explicitKind: null,
    });
    expect(parseStatementAmountToken("-A$1,234.56")).toMatchObject({
      absCents: 123456,
      sign: -1,
    });
    expect(parseStatementAmountToken("($42.90)")).toMatchObject({
      absCents: 4290,
      sign: -1,
    });
    expect(parseStatementAmountToken("89.10-")).toMatchObject({
      absCents: 8910,
      sign: -1,
    });
    expect(parseStatementAmountToken("−19.99")).toMatchObject({
      absCents: 1999,
      sign: -1,
    });
    expect(parseStatementAmountToken("1.234,56 EUR")).toMatchObject({
      absCents: 123456,
      sign: 1,
    });
    expect(parseStatementAmountToken("14,50")).toMatchObject({
      absCents: 1450,
      sign: 1,
    });
    expect(parseStatementAmountToken("55.00 DR")).toMatchObject({
      absCents: 5500,
      explicitKind: "debit",
    });
    expect(parseStatementAmountToken("120.00 CR")).toMatchObject({
      absCents: 12000,
      explicitKind: "credit",
    });
    expect(parseStatementAmountToken("1 200.00")).toMatchObject({
      absCents: 120000,
      sign: 1,
    });
    expect(parseStatementAmountToken("0.00")).toMatchObject({ absCents: 0 });
    expect(parseStatementAmountToken("—")).toBeNull();
    expect(parseStatementAmountToken("not-a-number")).toBeNull();
  });
});

describe("parseBankStatementText — structured formats", () => {
  it("parses headerless CSV exports (e.g. CommBank style) using balance relation", () => {
    const csv = [
      '22/11/2026,"-14.50","CORNER COFFEE SYDNEY","+985.50"',
      '21/11/2026,"+100.00","REFUND SAMPLE STORE","+1000.00"',
      '20/11/2026,"-50.00","METRO GROCER","+900.00"',
    ].join("\n");

    const res = parseBankStatementText(csv, { fileName: "statement.csv" });
    expect(res.format).toBe("csv");
    expect(res.detectedDateOrder).toBe("dmy");
    expect(res.dateOrderAmbiguous).toBe(false);
    expect(res.rows).toHaveLength(3);
    expect(res.rows[0]).toMatchObject({
      txDate: "2026-11-22",
      description: "CORNER COFFEE SYDNEY",
      amountCents: 1450,
      occurrenceIndex: 1,
    });
    expect(res.rows[1]).toMatchObject({
      txDate: "2026-11-21",
      amountCents: -10000,
    });
  });

  it("skips metadata banners, parses split Debit/Credit columns, filters boilerplate & declined rows", () => {
    const csv = [
      "\uFEFFAccount Name: Everyday Access",
      "Statement Period: 01/11/2026 - 30/11/2026",
      "",
      "Transaction Date,Description,Debit,Credit,Balance,Status",
      "01/11/2026,Opening Balance,,,1000.00,Posted",
      '14/11/2026,"Sample Bistro, CBD",64.25,,935.75,Posted',
      "15/11/2026,Demo Employer Salary,,2500.00,3435.75,Posted",
      "16/11/2026,Declined Test Merchant,99.00,,3435.75,Declined",
      "30/11/2026,Closing Balance,,,3435.75,Posted",
    ].join("\r\n");

    const res = parseBankStatementText(csv);
    expect(res.rows).toHaveLength(2);
    expect(res.rows[0]).toMatchObject({
      txDate: "2026-11-14",
      description: "Sample Bistro, CBD",
      amountCents: 6425,
    });
    expect(res.rows[1]).toMatchObject({
      txDate: "2026-11-15",
      description: "Demo Employer Salary",
      amountCents: -250000,
    });
    expect(res.skippedBoilerplateCount).toBe(2);
    expect(res.skippedStatusCount).toBe(1);
  });

  it("auto-detects positive-charge credit card CSVs and supports invertSigns override", () => {
    const csv = [
      "Date,Description,Amount",
      "18/11/2026,City Pharmacy,28.40",
      "19/11/2026,BPAY Payment Received - Thank You,-200.00",
    ].join("\n");

    const auto = parseBankStatementText(csv);
    expect(auto.detectedSignMode).toBe("debit_positive");
    expect(auto.rows.map((r) => r.amountCents)).toEqual([2840, -20000]);

    const flipped = parseBankStatementText(csv, { invertSigns: true });
    expect(flipped.rows.map((r) => r.amountCents)).toEqual([-2840, 20000]);
  });

  it("parses European semicolon-delimited CSVs with comma decimals and US MM/DD/YYYY dates", () => {
    const eu = [
      "Datum;Verwendungszweck;Betrag",
      "25.11.2026;Baeckerei Mitte;-8,75",
      "26.11.2026;Gehalt;1.850,00",
    ].join("\n");
    const euRes = parseBankStatementText(eu);
    expect(euRes.rows.map((r) => [r.txDate, r.amountCents])).toEqual([
      ["2026-11-25", 875],
      ["2026-11-26", -185000],
    ]);

    const us = [
      "Date,Payee,Amount",
      "11/24/2026,Harbor Cafe,-6.50",
      "11/25/2026,Bookstore,-22.00",
    ].join("\n");
    const usRes = parseBankStatementText(us, { defaultDateOrder: "dmy" });
    expect(usRes.detectedDateOrder).toBe("mdy");
    expect(usRes.rows[0]?.txDate).toBe("2026-11-24");
  });

  it("flags ambiguous numeric dates and honours explicit dateOrder override", () => {
    const csv = "Date,Description,Amount\n04/05/2026,Bakery,-9.00";
    const dmy = parseBankStatementText(csv, {
      defaultDateOrder: defaultDateOrderForCurrency("AUD"),
    });
    expect(dmy.dateOrderAmbiguous).toBe(true);
    expect(dmy.rows[0]?.txDate).toBe("2026-05-04");

    const mdy = parseBankStatementText(csv, {
      dateOrder: defaultDateOrderForCurrency("USD"),
    });
    expect(mdy.rows[0]?.txDate).toBe("2026-04-05");
  });

  it("parses OFX v1 SGML with unclosed tags, masked ACCTID, and XML entities", () => {
    const ofx = `
OFXHEADER:100
DATA:OFXSGML
<OFX>
<BANKMSGSRSV1>
<ACCTID>06200012345678
<BANKTRANLIST>
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20261117120000[+11:AEDT]
<TRNAMT>-31.80
<NAME>BREAD &amp; BUTTER
<MEMO>CITY STORE
<STMTTRN>
<TRNTYPE>CREDIT
<DTPOSTED>20261118
<TRNAMT>15.00
<NAME>CASHBACK
</BANKTRANLIST>
</OFX>`;
    const res = parseBankStatementText(ofx, { fileName: "export.ofx" });
    expect(res.format).toBe("ofx");
    expect(res.detectedAccountLabel).toBe("Account ••5678");
    expect(res.rows).toHaveLength(2);
    expect(res.rows[0]).toMatchObject({
      txDate: "2026-11-17",
      description: "BREAD & BUTTER — CITY STORE",
      amountCents: 3180,
      cardLabel: "Account ••5678",
    });
    expect(res.rows[1]).toMatchObject({
      txDate: "2026-11-18",
      description: "CASHBACK",
      amountCents: -1500,
    });
  });

  it("parses QIF exports including apostrophe 2-digit years and duplicate occurrence indices", () => {
    const qif = [
      "!Type:Bank",
      "D23/11'26",
      "T-4.50",
      "PCorner Coffee",
      "^",
      "D23/11'26",
      "T-4.50",
      "PCorner Coffee",
      "^",
    ].join("\n");
    const res = parseBankStatementText(qif, { fileName: "bank.qif" });
    expect(res.format).toBe("qif");
    expect(res.rows).toHaveLength(2);
    expect(res.rows[0]?.txDate).toBe("2026-11-23");
    expect(res.rows[0]?.occurrenceIndex).toBe(1);
    expect(res.rows[1]?.occurrenceIndex).toBe(2);
  });

  it("parses TSV exports and DR/CR indicator columns", () => {
    const tsv = [
      "Date\tMerchant\tAmount\tDR/CR",
      "2026-12-01\tMetro Fuel\t68.00\tDR",
      "2026-12-02\tFuel Rebate\t4.00\tCR",
    ].join("\n");
    const res = parseBankStatementText(tsv, { fileName: "export.tsv" });
    expect(res.format).toBe("tsv");
    expect(res.rows.map((r) => [r.txDate, r.amountCents])).toEqual([
      ["2026-12-01", 6800],
      ["2026-12-02", -400],
    ]);
  });
});

describe("parseBankStatementText — PDF/free-text statements", () => {
  it("resolves Dec-to-Jan year rollover, wrapped descriptions, and unsigned running balance deltas", () => {
    const text = [
      "Sample National Bank",
      "Statement Period: 20 Dec 2025 - 19 Jan 2026",
      "Date\tDescription\tDebit\tCredit\tBalance",
      "20 Dec\tOpening Balance\t1,000.00",
      "29 Dec\tLOCAL SUPERMARKET",
      "Card xx4321",
      "\t85.50\t914.50",
      "Page 1 of 2",
      "03 Jan\tDIRECT CREDIT REFUND\t25.00\t939.50",
      "19 Jan\tClosing Balance\t939.50",
    ].join("\n");

    const res = parseBankStatementText(text, { formatHint: "text" });
    expect(res.format).toBe("text");
    expect(res.rows).toHaveLength(2);
    expect(res.rows[0]).toMatchObject({
      txDate: "2025-12-29",
      description: "LOCAL SUPERMARKET Card xx4321",
      amountCents: 8550,
    });
    expect(res.rows[1]).toMatchObject({
      txDate: "2026-01-03",
      description: "DIRECT CREDIT REFUND",
      amountCents: -2500,
    });
  });

  it("handles dual-date lines (posted + transaction date) and DR/CR annotations", () => {
    const text = [
      "Statement Date: 10 Dec 2026",
      "04 Dec\t02 Dec\tCITY PHARMACY\t19.40 DR",
      "06 Dec\t05 Dec\tSTORE REFUND\t10.00 CR",
    ].join("\n");

    const res = parseBankStatementText(text, { formatHint: "text" });
    expect(res.rows.map((r) => [r.txDate, r.description, r.amountCents])).toEqual([
      ["2026-12-02", "CITY PHARMACY", 1940],
      ["2026-12-05", "STORE REFUND", -1000],
    ]);
  });

  it("returns empty safely for blank text", () => {
    const res = parseBankStatementText("   \n  ");
    expect(res.rows).toEqual([]);
  });
});

describe("canonicalizeStatementMerchant & classifyStatementDuplicates", () => {
  it("normalizes card-rail noise while keeping brand identity intact", () => {
    expect(
      canonicalizeStatementMerchant(
        "VISA PURCHASE SAMPLEGROCER 1234 SYDNEY NSW AU",
      ),
    ).toBe("samplegrocer sydney");
    expect(canonicalizeStatementMerchant("UBER *EATS SYDNEY AU")).toBe(
      "uber eats sydney",
    );
    expect(canonicalizeStatementMerchant("SQ *CORNER CAFE")).toBe("corner cafe");
  });

  it("performs 1-to-1 multiset exact matching, Apple Pay settlement matching, and scopes partner checks to Together", () => {
    const memberA = "00000000-0000-4000-8000-000000000001";
    const memberB = "00000000-0000-4000-8000-000000000002";

    const existing: ExistingTransactionForDedupe[] = [
      {
        id: "ex-coffee-1",
        memberId: memberA,
        status: "logged",
        budgetScope: "personal",
        txDate: "2026-12-01",
        description: "Corner Coffee",
        merchantRaw: null,
        categoryType: "DINING OUT",
        amountCents: 450,
      },
      {
        id: "ex-apple-pay",
        memberId: memberA,
        status: "logged",
        budgetScope: "personal",
        txDate: "2026-12-02",
        description: "Freshmarket",
        merchantRaw: "FRESHMARKET",
        categoryType: "GROCERIES",
        amountCents: 5230,
      },
      {
        id: "ex-renamed",
        memberId: memberA,
        status: "inbox",
        budgetScope: "personal",
        txDate: "2026-12-03",
        description: "Quick Lunch",
        merchantRaw: null,
        categoryType: null,
        amountCents: 1800,
      },
      {
        id: "ex-partner-together",
        memberId: memberB,
        status: "logged",
        budgetScope: "together",
        txDate: "2026-12-04",
        description: "Harbor Bistro",
        merchantRaw: null,
        categoryType: "DINING OUT",
        amountCents: 9400,
      },
      {
        id: "ex-partner-personal",
        memberId: memberB,
        status: "logged",
        budgetScope: "personal",
        txDate: "2026-12-05",
        description: "City Gym",
        merchantRaw: null,
        categoryType: "PERSONAL CARE",
        amountCents: 3000,
      },
    ];

    const candidates = [
      { id: "c1", txDate: "2026-12-01", amountCents: 450, description: "CORNER COFFEE" },
      { id: "c2", txDate: "2026-12-01", amountCents: 450, description: "CORNER COFFEE" },
      {
        id: "c3",
        txDate: "2026-12-04",
        amountCents: 5230,
        description: "VISA PURCHASE FRESHMARKET 4412 NSW AU",
      },
      { id: "c4", txDate: "2026-12-03", amountCents: 1800, description: "SQ *NOODLE BAR" },
      { id: "c5", txDate: "2026-12-05", amountCents: 9400, description: "HARBOR BISTRO CBD" },
      { id: "c6", txDate: "2026-12-05", amountCents: 3000, description: "CITY GYM" },
    ];

    const matches = classifyStatementDuplicates(candidates, existing, memberA);
    expect(matches.c1?.kind).toBe("exact");
    expect(matches.c2?.kind).toBe("none"); // 2nd genuine coffee preserved
    expect(matches.c3?.kind).toBe("possible");
    expect(matches.c3?.matchedTransactionId).toBe("ex-apple-pay");
    expect(matches.c4?.kind).toBe("possible");
    expect(matches.c4?.reason).toBe("Same date and amount");
    expect(matches.c5?.kind).toBe("possible");
    expect(matches.c5?.matchedIsSharedPartner).toBe(true);
    expect(matches.c6?.kind).toBe("none"); // Partner's personal row ignored
  });

  it("builds distinct occurrence-indexed dedupe preimages for identical same-day rows", () => {
    const base = {
      memberId: "m-1",
      txDate: "2026-12-01",
      amountCents: 500,
      description: "  Corner   Coffee ",
    };
    expect(buildStatementDedupeInput({ ...base, occurrenceIndex: 1 })).not.toBe(
      buildStatementDedupeInput({ ...base, occurrenceIndex: 2 }),
    );
    expect(buildStatementDedupeInput({ ...base, occurrenceIndex: 1 })).toBe(
      "v1|stmt|m-1|2026-12-01|500|corner coffee|1",
    );
  });

  it("rejects mixed-sign accounting parenthesis tokens like (+42.50)", () => {
    expect(parseStatementAmountToken("(+42.50)")).toBeNull();
    expect(parseStatementAmountToken("( +$42.50 )")).toBeNull();
    expect(parseStatementAmountToken("(42.50)")).toMatchObject({
      absCents: 4250,
      sign: -1,
    });
  });

  it("masks formatted 16-digit PANs and hyphenated BSB/account numbers in CSV cardLabel", () => {
    const csv = [
      "Date,Description,Amount,Card Number",
      "01/12/2026,Cafe A,-12.50,Visa 4111 1111 1111 1234",
      "02/12/2026,Cafe B,-8.00,4111-1111-1111-5678",
      "03/12/2026,Transfer C,-25.00,BSB 062-000 1234 9876",
      "04/12/2026,Cafe D,-4.50,Visa 4321",
    ].join("\n");
    const parsed = parseBankStatementText(csv, { formatHint: "csv" });
    expect(parsed.rows).toHaveLength(4);
    expect(parsed.rows[0]?.cardLabel).toBe("Visa ••1234");
    expect(parsed.rows[1]?.cardLabel).toBe("••5678");
    expect(parsed.rows[2]?.cardLabel).toBe("BSB ••9876");
    expect(parsed.rows[3]?.cardLabel).toBe("Visa 4321");
  });

  it("scans free-text lines containing 500 consecutive spaces without ReDoS (< 25ms)", () => {
    const adversarial = [
      `01 Dec 2026 (${" ".repeat(500)}x`,
      `02 Dec 2026 (dr ${" ".repeat(500)}x`,
      "03 Dec 2026 Corner Coffee 12.50",
    ].join("\n");
    const start = performance.now();
    const parsed = parseBankStatementText(adversarial, { formatHint: "text" });
    const elapsedMs = performance.now() - start;
    expect(elapsedMs).toBeLessThan(25);
    expect(parsed.rows.some((r) => r.description.includes("Corner Coffee") && r.amountCents === 1250)).toBe(true);
  });
});
