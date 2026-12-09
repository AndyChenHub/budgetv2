import { describe, expect, it } from "vitest";
import {
  classifyStatementDuplicates,
  parseBankStatementText,
  type ExistingTransactionForDedupe,
} from "../index";

describe("Global bank statement compatibility matrix (26 real-world layouts)", () => {
  it("1. CommBank (AU) headerless CSV with running balance", () => {
    const raw = [
      '05/12/2026,"-14.50","CORNER COFFEE SYDNEY NSW","+1,485.50"',
      '04/12/2026,"+500.00","FAST TRANSFER FROM SAVINGS","+1,500.00"',
    ].join("\n");
    const r = parseBankStatementText(raw, { fileName: "CSVData.csv" });
    expect(r.rows.map((x) => [x.txDate, x.amountCents])).toEqual([
      ["2026-12-05", 1450],
      ["2026-12-04", -50000],
    ]);
  });

  it("2. CommBank (AU) Smart Access PDF text with CR balance suffix", () => {
    const raw = [
      "Commonwealth Sample Bank",
      "Statement Period  1 Nov 2026 - 30 Nov 2026",
      "Date\tTransaction\tDebit\tCredit\tBalance",
      "01 Nov\tOPENING BALANCE\t$1,000.00 CR",
      "02 Nov\tFast Transfer From Savings\t$500.00\t$1,500.00 CR",
      "03 Nov\tCard xx1234 Sample Grocer\t$42.80\t$1,457.20 CR",
      "30 Nov\tCLOSING BALANCE\t$1,457.20 CR",
    ].join("\n");
    const r = parseBankStatementText(raw, { formatHint: "text" });
    expect(r.rows.map((x) => [x.txDate, x.amountCents])).toEqual([
      ["2026-11-02", -50000],
      ["2026-11-03", 4280],
    ]);
  });

  it("3. ANZ (AU) headerless 3-column CSV (no running balance)", () => {
    const raw = [
      '14/11/2026,"-18.90","VISA DEBIT PURCHASE CARD 4321 BAKERY"',
      '15/11/2026,"125.00","PAYMENT RECEIVED REF 991"',
    ].join("\n");
    const r = parseBankStatementText(raw, { fileName: "ANZ.csv" });
    expect(r.rows.map((x) => [x.txDate, x.amountCents])).toEqual([
      ["2026-11-14", 1890],
      ["2026-11-15", -12500],
    ]);
  });

  it("4. ANZ (AU) PDF text with overdrawn DR running balance crossing zero", () => {
    const raw = [
      "Statement Period: 01 Nov 2026 to 30 Nov 2026",
      "Date\tTransaction Details\tWithdrawals ($)\tDeposits ($)\tBalance ($)",
      "01 Nov\tOpening Balance\t50.00 CR",
      "02 Nov\tSample Hardware\t80.00\t30.00 DR",
      "03 Nov\tDirect Credit Refund\t100.00\t70.00 CR",
    ].join("\n");
    const r = parseBankStatementText(raw, { formatHint: "text" });
    expect(r.rows.map((x) => [x.txDate, x.amountCents])).toEqual([
      ["2026-11-02", 8000],
      ["2026-11-03", -10000],
    ]);
  });

  it("5. Westpac / St.George (AU) CSV with Debit Amount / Credit Amount", () => {
    const raw = [
      "Bank Account,Date,Narrative,Debit Amount,Credit Amount,Balance,Categories,Serial",
      "032000123456,16/11/2026,DEBIT CARD PURCHASE CITY CHEMIST,22.40,,1977.60,Health,",
      "032000123456,17/11/2026,DEPOSIT ONLINE 1234 REFUND,,12.40,1990.00,Other,",
    ].join("\n");
    const r = parseBankStatementText(raw, { fileName: "Data_export.csv" });
    expect(r.rows.map((x) => [x.txDate, x.amountCents])).toEqual([
      ["2026-11-16", 2240],
      ["2026-11-17", -1240],
    ]);
    // Must mask long bank account numbers automatically.
    expect(r.rows[0]?.cardLabel).not.toContain("032000123456");
  });

  it("6. NAB (AU) CSV with empty header column and DD Mon YY dates", () => {
    const raw = [
      "Date,Amount,Account Number,,Transaction Type,Transaction Details,Balance,Category,Merchant Name",
      "18 Nov 26,-36.50,123456789,,VISA DEBIT,V1234 17/11 LOCAL BISTRO,1200.00,Dining,Local Bistro",
      "19 Nov 26,2000.00,123456789,,DIRECT CREDIT,DEMO EMPLOYER PAY,3200.00,Income,",
    ].join("\n");
    const r = parseBankStatementText(raw, { fileName: "TransactionHistory.csv" });
    expect(r.rows.map((x) => [x.txDate, x.amountCents])).toEqual([
      ["2026-11-18", 3650],
      ["2026-11-19", -200000],
    ]);
  });

  it("7. Up Bank (AU) CSV with ISO timestamp, Subtotal, Round Up, and Total (AUD)", () => {
    const raw = [
      "Time,BSB/Account Number,Account Name,Transaction Type,Payee,Description,Category,Tags,Subtotal (AUD),Currency,Subtotal (Transaction Currency),Round Up (AUD),Total (AUD),Payment Method,Settled Date",
      "2026-11-14T09:15:00+11:00,633-123 123456,Spending,Purchase,Laneway Coffee,Flat white,Cafes,,-4.50,AUD,-4.50,-0.50,-5.00,Apple Pay,2026-11-15T01:00:00+11:00",
      "2026-11-15T12:00:00+11:00,633-123 123456,Spending,Salary,Demo Employer,Payroll,,,2500.00,AUD,2500.00,,2500.00,,2026-11-15T12:00:00+11:00",
    ].join("\n");
    const r = parseBankStatementText(raw, { fileName: "up-transactions.csv" });
    expect(r.rows).toHaveLength(2);
    expect(r.rows[0]?.txDate).toBe("2026-11-14");
    expect(r.rows[0]?.amountCents).toBe(500);
    expect(r.rows[1]?.amountCents).toBe(-250000);
  });

  it("8. ING (AU) CSV with Credit column before Debit and negative Debit figures", () => {
    const raw = [
      "Date,Description,Credit,Debit,Balance",
      "20/11/2026,Visa Purchase Fuel Stop,,-64.15,1500.00",
      "21/11/2026,Internal Interest Credit,4.15,,1504.15",
    ].join("\n");
    const r = parseBankStatementText(raw, { fileName: "Transactions.csv" });
    expect(r.rows.map((x) => [x.txDate, x.amountCents])).toEqual([
      ["2026-11-20", 6415],
      ["2026-11-21", -415],
    ]);
  });

  it("9. Macquarie (AU) CSV with Debit, Credit, Balance, and Original Amount", () => {
    const raw = [
      "Transaction Date,Details,Account,Category,Subcategory,Tags,Notes,Debit,Credit,Balance,Original Amount,Original Currency",
      "22 Nov 2026,Overseas App Store,Transaction,Tech,Apps,,,15.99,,800.00,9.99,USD",
      "23 Nov 2026,Cashback Promo,Transaction,Other,,,, ,5.00,805.00,5.00,AUD",
    ].join("\n");
    const r = parseBankStatementText(raw, { fileName: "macquarie.csv" });
    expect(r.rows.map((x) => [x.txDate, x.amountCents])).toEqual([
      ["2026-11-22", 1599],
      ["2026-11-23", -500],
    ]);
  });

  it("10. ubank (AU) CSV with 'Date and time' column ('09:42am 14 Nov 26')", () => {
    const raw = [
      "Date and time,Description,Debit,Credit,From account,To account,Payment type,Category,Receipt number,Transaction ID",
      "09:42am 14 Nov 26,Corner Bakery,11.20,,Spend,,Visa Debit,Food,111,abc-1",
      "06:00pm 15 Nov 26,Transfer Refund,,20.00,,Spend,Osko,Other,112,abc-2",
    ].join("\n");
    const r = parseBankStatementText(raw, { fileName: "ubank.csv" });
    expect(r.rows.map((x) => [x.txDate, x.amountCents])).toEqual([
      ["2026-11-14", 1120],
      ["2026-11-15", -2000],
    ]);
  });

  it("11. Bankwest (AU) CSV using 'Narration' header", () => {
    const raw = [
      "BSB Number,Account Number,Transaction Date,Narration,Cheque,Debit,Credit,Balance,Transaction Type",
      "302-162,1234567,24/11/2026,METRO MARKET PERTH,,73.10,,926.90,EFT",
    ].join("\n");
    const r = parseBankStatementText(raw);
    expect(r.rows[0]).toMatchObject({
      txDate: "2026-11-24",
      description: "METRO MARKET PERTH",
      amountCents: 7310,
    });
  });

  it("12. American Express (AU/US) CSV with multiline quoted description & positive charges", () => {
    const raw = [
      "Date,Description,Card Member,Account #,Amount,Extended Details",
      '25/11/2026,"SAMPLE AIRLINES\nSYDNEY AU",A MEMBER,-11005,349.00,"Flight ticket"',
      '26/11/2026,"BPAY PAYMENT - THANK YOU",A MEMBER,-11005,-349.00,"Payment"',
    ].join("\n");
    const r = parseBankStatementText(raw, { fileName: "activity.csv" });
    expect(r.rows.map((x) => [x.txDate, x.description, x.amountCents])).toEqual([
      ["2026-11-25", "SAMPLE AIRLINES SYDNEY AU — Flight ticket", 34900],
      ["2026-11-26", "BPAY PAYMENT - THANK YOU", -34900],
    ]);
  });

  it("13. American Express PDF text with 'November 12, 2026' written US dates", () => {
    const raw = [
      "Statement Closing Date November 30, 2026",
      "November 12, 2026  SAMPLE HOTEL MELBOURNE  $210.00",
      "November 15, 2026  PAYMENT RECEIVED - THANK YOU  -$210.00",
    ].join("\n");
    const r = parseBankStatementText(raw, { formatHint: "text" });
    expect(r.rows.map((x) => [x.txDate, x.amountCents])).toEqual([
      ["2026-11-12", 21000],
      ["2026-11-15", -21000],
    ]);
  });

  it("14. Wise multi-currency CSV (DD-MM-YYYY + Total fees column)", () => {
    const raw = [
      "TransferWise ID,Date,Amount,Currency,Description,Payment Reference,Running Balance,Merchant,Total fees",
      "CARD-1,27-11-2026,-45.20,AUD,Card transaction of 45.20 AUD issued by Tokyo Ramen,,454.80,Tokyo Ramen,0.45",
      "TRANSFER-2,28-11-2026,300.00,AUD,Received money from Demo Sender,,754.80,,0.00",
    ].join("\n");
    const r = parseBankStatementText(raw, { fileName: "statement_wise.csv" });
    expect(r.rows.map((x) => [x.txDate, x.amountCents])).toEqual([
      ["2026-11-27", 4520],
      ["2026-11-28", -30000],
    ]);
  });

  it("15. Revolut CSV with timestamps and REVERTED / COMPLETED state filtering", () => {
    const raw = [
      "Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance",
      "CARD_PAYMENT,Current,2026-11-20 08:12:33,2026-11-21 04:00:00,City Transit,-3.80,0.00,AUD,COMPLETED,196.20",
      "CARD_PAYMENT,Current,2026-11-20 08:13:00,,City Transit,-3.80,0.00,AUD,REVERTED,196.20",
    ].join("\n");
    const r = parseBankStatementText(raw, { fileName: "account-statement.csv" });
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ txDate: "2026-11-20", amountCents: 380 });
    expect(r.skippedStatusCount).toBe(1);
  });

  it("16. Chase (US) Credit Card CSV (MM/DD/YYYY)", () => {
    const raw = [
      "Transaction Date,Post Date,Description,Category,Type,Amount,Memo",
      "11/28/2026,11/29/2026,FRESH FOODS MARKET,Groceries,Sale,-84.12,",
      "11/29/2026,11/30/2026,AUTOMATIC PAYMENT - THANK,Payment,Payment,84.12,",
    ].join("\n");
    const r = parseBankStatementText(raw, { fileName: "Chase1234.CSV" });
    expect(r.rows.map((x) => [x.txDate, x.amountCents])).toEqual([
      ["2026-11-28", 8412],
      ["2026-11-29", -8412],
    ]);
  });

  it("17. Bank of America (US) CSV with leading summary block", () => {
    const raw = [
      "Description,,Summary Amt.",
      'Beginning balance as of 11/01/2026,,"1,000.00"',
      'Total credits,,"500.00"',
      'Total debits,,"-75.00"',
      'Ending balance as of 11/30/2026,,"1,425.00"',
      "",
      "Date,Description,Amount,Running Bal.",
      '11/01/2026,Beginning balance as of 11/01/2026,,"1,000.00"',
      '11/19/2026,CORNER HARDWARE,"-75.00","925.00"',
      '11/22/2026,PAYROLL DEPOSIT,"500.00","1,425.00"',
    ].join("\n");
    const r = parseBankStatementText(raw, { fileName: "stmt.csv" });
    expect(r.rows.map((x) => [x.txDate, x.amountCents])).toEqual([
      ["2026-11-19", 7500],
      ["2026-11-22", -50000],
    ]);
  });

  it("18. Capital One (US) CSV with Card No. and split Debit/Credit", () => {
    const raw = [
      "Transaction Date,Posted Date,Card No.,Description,Category,Debit,Credit",
      "2026-11-21,2026-11-22,8842,DOWNTOWN DINER,Dining,29.50,",
      "2026-11-23,2026-11-23,8842,CREDIT ADJUSTMENT,Other,,5.50",
    ].join("\n");
    const r = parseBankStatementText(raw);
    expect(r.rows.map((x) => [x.txDate, x.amountCents])).toEqual([
      ["2026-11-21", 2950],
      ["2026-11-23", -550],
    ]);
  });

  it("19. Monzo (UK) CSV with Amount & separate Local amount columns", () => {
    const raw = [
      "Transaction ID,Date,Time,Type,Name,Emoji,Category,Amount,Currency,Local amount,Local currency,Notes and #tags,Description",
      "tx_1,23/11/2026,13:05:00,Card payment,Pret Sample,,Eating out,-6.45,GBP,-6.45,GBP,,PRET LONDON",
      "tx_2,24/11/2026,09:00:00,Faster payment,Sample Friend,,General,20.00,GBP,20.00,GBP,Dinner split,SPLIT",
    ].join("\n");
    const r = parseBankStatementText(raw, { fileName: "MonzoDataExport.csv" });
    expect(r.rows.map((x) => [x.txDate, x.amountCents])).toEqual([
      ["2026-11-23", 645],
      ["2026-11-24", -2000],
    ]);
  });

  it("20. Starling (UK) CSV with 'Counter Party' & 'Amount (GBP)'", () => {
    const raw = [
      "Date,Counter Party,Reference,Type,Amount (GBP),Balance (GBP),Spending Category",
      "25/11/2026,Underground Rail,TFL,CONTACTLESS,-4.90,412.10,TRANSPORT",
    ].join("\n");
    const r = parseBankStatementText(raw);
    expect(r.rows[0]).toMatchObject({
      txDate: "2026-11-25",
      amountCents: 490,
    });
  });

  it("21. German bank semicolon CSV (Buchungstag;Buchungstext;Betrag)", () => {
    const raw = [
      '"Buchungstag";"Wertstellung";"Umsatzart";"Buchungstext";"Betrag";"Währung"',
      '"26.11.2026";"26.11.2026";"Kartenzahlung";"Supermarkt Nord";"-1.234,56";"EUR"',
      '"27.11.2026";"27.11.2026";"Gutschrift";"Erstattung";"45,00";"EUR"',
    ].join("\n");
    const r = parseBankStatementText(raw, { fileName: "umsaetze.csv" });
    expect(r.rows.map((x) => [x.txDate, x.amountCents])).toEqual([
      ["2026-11-26", 123456],
      ["2026-11-27", -4500],
    ]);
  });

  it("22. French bank semicolon CSV (Date;Libellé;Débit;Crédit) with accented headers & space thousands", () => {
    const raw = [
      "Date;Libellé;Débit;Crédit",
      "28/11/2026;Boulangerie Centrale;1 012,30;",
      "29/11/2026;Virement Recu;;250,00",
    ].join("\n");
    const r = parseBankStatementText(raw, { fileName: "releve.csv" });
    expect(r.rows.map((x) => [x.txDate, x.amountCents])).toEqual([
      ["2026-11-28", 101230],
      ["2026-11-29", -25000],
    ]);
  });

  it("23. ASB / BNZ (NZ) CSV with Payee + Memo + Amount", () => {
    const raw = [
      "Date,Unique Id,Tran Type,Cheque Number,Payee,Memo,Amount",
      "2026/11/28,2026112801,EFTPOS,,Countdown Sample,Auckland,-61.75",
    ].join("\n");
    const r = parseBankStatementText(raw);
    expect(r.rows[0]).toMatchObject({
      txDate: "2026-11-28",
      description: "Countdown Sample — Auckland",
      amountCents: 6175,
    });
  });

  it("24. OFX v2 XML credit card statement", () => {
    const raw = `<?xml version="1.0" encoding="UTF-8"?>
<OFX>
  <CREDITCARDMSGSRSV1>
    <CCSTMTTRNRS>
      <CCSTMTRS>
        <CCACCTFROM><ACCTID>4111111111119876</ACCTID></CCACCTFROM>
        <BANKTRANLIST>
          <STMTTRN>
            <TRNTYPE>DEBIT</TRNTYPE>
            <DTPOSTED>20261129183000.000[-5:EST]</DTPOSTED>
            <TRNAMT>-72.35</TRNAMT>
            <NAME>METRO CINEMA</NAME>
          </STMTTRN>
        </BANKTRANLIST>
      </CCSTMTRS>
    </CCSTMTTRNRS>
  </CREDITCARDMSGSRSV1>
</OFX>`;
    const r = parseBankStatementText(raw, { fileName: "card.qfx" });
    expect(r.format).toBe("ofx");
    expect(r.detectedAccountLabel).toBe("Account ••9876");
    expect(r.rows[0]).toMatchObject({
      txDate: "2026-11-29",
      description: "METRO CINEMA",
      amountCents: 7235,
    });
  });

  it("25. QIF !Type:CCard with space-padded legacy Quicken dates ('D 1/15'26')", () => {
    const raw = [
      "!Type:CCard",
      "D 1/15'26",
      "T-19.99",
      "PStreaming Service",
      "^",
    ].join("\n");
    const r = parseBankStatementText(raw, { fileName: "export.qif" });
    expect(r.rows[0]).toMatchObject({
      txDate: "2026-01-15",
      description: "Streaming Service",
      amountCents: 1999,
    });
  });

  it("26. Adversarial inputs, leap dates, precision bounds, and 1,500-row volume safety", () => {
    const adv = [
      "Date,Description,Amount",
      "2024-02-29,Valid Leap Day,-0.01",
      "2025-02-29,Invalid Leap Day,-10.00",
      "2026-11-30,=SUM(A1:A2) Merchant,-19.99",
      "2026-11-30,<script>alert(1)</script>,-2.34",
      "2026-11-30,'; DROP TABLE transactions; --,-9999999.99",
      "2026-11-30,Zero Row,0.00",
    ].join("\n");
    const r = parseBankStatementText(adv);
    expect(r.rows.map((x) => [x.txDate, x.amountCents])).toEqual([
      ["2024-02-29", 1],
      ["2026-11-30", 1999],
      ["2026-11-30", 234],
      ["2026-11-30", 999999999],
    ]);

    // 1,500-row CSV + dedupe performance/integrity check
    const lines = ["Date,Description,Amount"];
    const existing: ExistingTransactionForDedupe[] = [];
    for (let i = 0; i < 1500; i += 1) {
      const day = String((i % 28) + 1).padStart(2, "0");
      const month = String((Math.floor(i / 28) % 12) + 1).padStart(2, "0");
      lines.push(`2026-${month}-${day},Merchant ${i},-${((i % 900) + 1)}.05`);
      if (i < 300) {
        existing.push({
          id: `ex-${i}`,
          memberId: "m1",
          status: "logged",
          budgetScope: "personal",
          txDate: `2026-${month}-${day}`,
          description: `Merchant ${i}`,
          merchantRaw: null,
          categoryType: "SHOPPING",
          amountCents: ((i % 900) + 1) * 100 + 5,
        });
      }
    }
    const big = parseBankStatementText(lines.join("\n"));
    expect(big.rows).toHaveLength(1500);
    const dupes = classifyStatementDuplicates(big.rows, existing, "m1");
    const exactCount = Object.values(dupes).filter((d) => d.kind === "exact").length;
    expect(exactCount).toBe(300);
  });

  it("27. HSBC / generic spaces-only PDF text (no tabs)", () => {
    const raw = [
      "Statement Period: 01 Nov 2026 - 30 Nov 2026",
      "Date         Description              Paid out    Paid in    Balance",
      "01 Nov 2026  Opening Balance                                 500.00",
      "14 Nov 2026  SAMPLE CAFE LONDON       12.50                  487.50",
      "16 Nov 2026  REFUND ONLINE SHOP                   20.00      507.50",
    ].join("\n");
    const r = parseBankStatementText(raw, { formatHint: "text" });
    expect(r.rows.map((x) => [x.txDate, x.amountCents])).toEqual([
      ["2026-11-14", 1250],
      ["2026-11-16", -2000],
    ]);
  });

  it("28. Spanish & Italian bank semicolon CSVs", () => {
    const es = [
      "Fecha;Concepto;Importe",
      "28/11/2026;Cafeteria Sol;-4,20",
      "29/11/2026;Nomina;1.600,00",
    ].join("\n");
    expect(parseBankStatementText(es).rows.map((x) => [x.txDate, x.amountCents])).toEqual([
      ["2026-11-28", 420],
      ["2026-11-29", -160000],
    ]);

    const itCsv = [
      "Data;Descrizione;Addebiti;Accrediti",
      "28/11/2026;Forno Centrale;7,80;",
      "29/11/2026;Rimborso;;15,00",
    ].join("\n");
    expect(parseBankStatementText(itCsv).rows.map((x) => [x.txDate, x.amountCents])).toEqual([
      ["2026-11-28", 780],
      ["2026-11-29", -1500],
    ]);
  });

  it("29. Credit-card liability PDF where running balance increases on purchases and drops on payment", () => {
    const raw = [
      "Statement Period: 01 Nov 2026 - 30 Nov 2026",
      "Date\tDescription\tAmount\tBalance",
      "01 Nov\tOpening Balance\t100.00",
      "05 Nov\tCITY GROCERS\t45.00\t145.00",
      "10 Nov\tPAYMENT RECEIVED - THANK YOU\t145.00\t0.00",
    ].join("\n");
    const r = parseBankStatementText(raw, { formatHint: "text" });
    expect(r.rows.map((x) => [x.txDate, x.amountCents])).toEqual([
      ["2026-11-05", 4500],
      ["2026-11-10", -14500],
    ]);
  });
});
