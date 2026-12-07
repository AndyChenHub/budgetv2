import { describe, expect, it } from "vitest";
import {
  columnLetterToIndex,
  dateToSheetsSerial,
  decodeSyncTag,
  encodeSyncTag,
  quoteSheetTabName,
  sanitizeSheetText,
} from "../sheets";

describe("sanitizeSheetText (AC-007)", () => {
  it("leaves normal merchant descriptions untouched (trimmed)", () => {
    expect(sanitizeSheetText("Woolworths Metro")).toBe("Woolworths Metro");
    expect(sanitizeSheetText("  Cafe Luna - Coffee  ")).toBe(
      "Cafe Luna - Coffee",
    );
  });

  it("neutralizes dangerous leading formula characters", () => {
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
    expect(quoteSheetTabName("Andy's Budget")).toBe("'Andy''s Budget'");
  });
});
