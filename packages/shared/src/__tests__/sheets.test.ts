import { describe, expect, it } from "vitest";
import {
  columnLetterToIndex,
  dateToSheetsSerial,
  decodeSyncTag,
  encodeSyncTag,
  formatCanonicalMonthTab,
  locateBoundedTableSlot,
  normalizeTabTitle,
  quoteSheetTabName,
  resolveMonthlySheetTab,
  sanitizeSheetText,
} from "../sheets";

describe("sanitizeSheetText (AC-007)", () => {
  it("leaves normal merchant descriptions untouched (trimmed)", () => {
    expect(sanitizeSheetText("Woolworths Metro")).toBe("Woolworths Metro");
    expect(sanitizeSheetText("  Cafe Luna - Coffee  ")).toBe(
      "Cafe Luna - Coffee",
    );
  });

  it("neutralizes dangerous leading formula characters including newlines and unicode whitespace", () => {
    expect(sanitizeSheetText("=CMD|'/C calc'!A0")).toBe("'=CMD|'/C calc'!A0");
    expect(sanitizeSheetText("+SUM(A1:A5)")).toBe("'+SUM(A1:A5)");
    expect(sanitizeSheetText("-2+3")).toBe("'-2+3");
    expect(sanitizeSheetText("@IMPORTXML()")).toBe("'@IMPORTXML()");
    expect(sanitizeSheetText("\t=1+1")).toBe("'\t=1+1");
    expect(sanitizeSheetText("\r=1+1")).toBe("'\r=1+1");
    expect(sanitizeSheetText("\n=1+1")).toBe("'\n=1+1");
    expect(sanitizeSheetText("\u00A0=1+1")).toBe("'\u00A0=1+1");
    expect(sanitizeSheetText("   =1+1")).toBe("'=1+1");
  });
});

describe("columnLetterToIndex", () => {
  it("converts A1 column letters to 0-based indices", () => {
    expect(columnLetterToIndex("A")).toBe(0);
    expect(columnLetterToIndex("D")).toBe(3);
    expect(columnLetterToIndex("J")).toBe(9);
    expect(columnLetterToIndex("M")).toBe(12);
    expect(columnLetterToIndex("Z")).toBe(25);
    expect(columnLetterToIndex("AA")).toBe(26);
    expect(columnLetterToIndex("ab")).toBe(27);
  });

  it("rejects empty or non-letter column strings", () => {
    expect(() => columnLetterToIndex("")).toThrow();
    expect(() => columnLetterToIndex("A1")).toThrow();
    expect(() => columnLetterToIndex("12")).toThrow();
  });
});

describe("dateToSheetsSerial", () => {
  it("computes Google Sheets epoch serial day numbers (1899-12-30)", () => {
    expect(dateToSheetsSerial("1899-12-30")).toBe(0);
    expect(dateToSheetsSerial("2000-01-01")).toBe(36526);
    expect(dateToSheetsSerial("2026-12-08")).toBe(46364);
  });

  it("rejects malformed or impossible calendar dates", () => {
    expect(() => dateToSheetsSerial("2026-02-30")).toThrow();
    expect(() => dateToSheetsSerial("08/12/2026")).toThrow();
    expect(() => dateToSheetsSerial("2026-13-01")).toThrow();
  });
});

describe("encodeSyncTag / decodeSyncTag", () => {
  it("round-trips compact base36 sequence identifiers", () => {
    for (const seq of [1, 42, 999, 5000, 123456]) {
      const tag = encodeSyncTag(seq);
      expect(tag.length).toBeLessThanOrEqual(6);
      expect(decodeSyncTag(tag)).toBe(seq);
    }
  });

  it("rejects non-positive or non-integer sequence values", () => {
    expect(() => encodeSyncTag(0)).toThrow();
    expect(() => encodeSyncTag(-5)).toThrow();
    expect(() => encodeSyncTag(1.5)).toThrow();
    expect(() => decodeSyncTag("")).toThrow();
    expect(() => decodeSyncTag("not-valid!")).toThrow();
  });
});

describe("quoteSheetTabName", () => {
  it("quotes tab names and escapes single quotes", () => {
    expect(quoteSheetTabName("budget")).toBe("'budget'");
    expect(quoteSheetTabName("Dec26 AQ")).toBe("'Dec26 AQ'");
    expect(quoteSheetTabName("Andy's Budget")).toBe("'Andy''s Budget'");
  });
});

describe("monthly member tab resolver", () => {
  const tabs = [
    { sheetId: 10, title: "Dec26 AQ", rowCount: 200 },
    { sheetId: 11, title: "Dec26AC", rowCount: 200 },
    { sheetId: 12, title: "Jul26 AC", rowCount: 200 },
    { sheetId: 13, title: "template AQ", rowCount: 200 },
  ];

  it("normalizes whitespace and case across monthly tabs", () => {
    expect(normalizeTabTitle(" Dec26  AQ ")).toBe("dec26aq");
    expect(formatCanonicalMonthTab("2027-01-05", "AQ")).toBe("Jan27 AQ");
    expect(resolveMonthlySheetTab(tabs, "2026-12-08", "AQ")?.sheetId).toBe(10);
    expect(resolveMonthlySheetTab(tabs, "2026-12-08", "AC")?.sheetId).toBe(11);
    expect(resolveMonthlySheetTab(tabs, "2026-07-15", "ac")?.sheetId).toBe(12);
    expect(resolveMonthlySheetTab(tabs, "2027-01-05", "AQ")).toBeNull();
  });

  it("throws on invalid date or empty sheet code", () => {
    expect(() => formatCanonicalMonthTab("bad", "AQ")).toThrow();
    expect(() => formatCanonicalMonthTab("2026-12-08", "   ")).toThrow();
  });
});

describe("locateBoundedTableSlot", () => {
  it("ignores summary Total rows above DATE header and locates next blank row above table Total", () => {
    const rows = [
      ["CATEGORY", "BUDGET", "ACTUAL", "LEFT"],
      ["SHOPPING", 200, 0, 200],
      ["Total", 200, 0, 200], // summary Total ABOVE DATE header
      ["DATE", "TRANSACTION", "CATEGORY", "ACTUAL"], // index 3
      ["2026-12-01", "Coffee", "DINING OUT", 5.5], // index 4
      ["", "", "", ""], // index 5
      ["", "", "", ""], // index 6
      ["Total", "", "", 5.5], // index 7
    ];
    expect(
      locateBoundedTableSlot(rows, {
        headerMarker: "DATE",
        footerMarker: "Total",
      }),
    ).toEqual({
      headerRowIndex: 3,
      totalRowIndex: 7,
      targetRowIndex: 5,
      insertRowAt: null,
    });
  });

  it("inserts at targetRowIndex when writing the last blank buffer row inside SUM range", () => {
    const rows = [
      ["DATE", "TRANSACTION", "CATEGORY", "ACTUAL"], // 0
      ["2026-12-01", "A", "GROCERIES", 10], // 1
      ["", "", "", ""], // 2 (last blank slot before Total!)
      ["Total", "", "", 10], // 3
    ];
    expect(
      locateBoundedTableSlot(rows, {
        headerMarker: "DATE",
        footerMarker: "Total",
      }),
    ).toEqual({
      headerRowIndex: 0,
      totalRowIndex: 3,
      targetRowIndex: 2,
      insertRowAt: 2,
    });
  });

  it("inserts at totalRowIndex when table is completely packed, or throws when autoInsertAboveTotal is false", () => {
    const rows = [
      ["DATE", "TRANSACTION", "CATEGORY", "ACTUAL"],
      ["2026-12-01", "A", "GROCERIES", 10],
      ["Total", "", "", 10],
    ];
    expect(
      locateBoundedTableSlot(rows, {
        headerMarker: "DATE",
        footerMarker: "Total",
        autoInsertAboveTotal: true,
      }).insertRowAt,
    ).toBe(2);

    expect(() =>
      locateBoundedTableSlot(rows, {
        headerMarker: "DATE",
        footerMarker: "Total",
        autoInsertAboveTotal: false,
      }),
    ).toThrow("full");
  });

  it("throws defensively when DATE header marker is missing from tab", () => {
    expect(() =>
      locateBoundedTableSlot([["INCOME", "EXPENSES"]], { headerMarker: "DATE" }),
    ).toThrow('Header marker "DATE" not found');
  });
});
