import { describe, expect, it } from "vitest";
import {
  centsToDecimalNumber,
  formatCents,
  parseCurrencyToCents,
} from "../money";

describe("parseCurrencyToCents", () => {
  it("parses plain numeric strings and avoids IEEE-754 float drift", () => {
    expect(parseCurrencyToCents("19.99")).toBe(1999);
    expect(parseCurrencyToCents("0.10")).toBe(10);
    expect(parseCurrencyToCents("0.01")).toBe(1);
    expect(parseCurrencyToCents("120")).toBe(12000);
    expect(parseCurrencyToCents("14.5")).toBe(1450);
    expect(parseCurrencyToCents(".50")).toBe(50);
    expect(parseCurrencyToCents("$.05")).toBe(5);
    expect(() => parseCurrencyToCents(".")).toThrow();
    expect(() => parseCurrencyToCents(".555")).toThrow();
  });

  it("parses Apple Pay Shortcuts currency formatted strings", () => {
    expect(parseCurrencyToCents("$14.50")).toBe(1450);
    expect(parseCurrencyToCents("A$1,234.56")).toBe(123456);
    expect(parseCurrencyToCents("AUD 42.90")).toBe(4290);
    expect(parseCurrencyToCents("  US$ 9.95  ")).toBe(995);
    expect(parseCurrencyToCents("$2,500")).toBe(250000);
  });

  it("parses safe numeric inputs", () => {
    expect(parseCurrencyToCents(19.99)).toBe(1999);
    expect(parseCurrencyToCents(250)).toBe(25000);
  });

  it("rejects zero, negative, malformed, or over-precision amounts by default", () => {
    expect(() => parseCurrencyToCents("0")).toThrow();
    expect(() => parseCurrencyToCents("$0.00")).toThrow();
    expect(() => parseCurrencyToCents("-14.50")).toThrow();
    expect(() => parseCurrencyToCents("$-14.50")).toThrow();
    expect(() => parseCurrencyToCents(-5)).toThrow();
    expect(() => parseCurrencyToCents("14.555")).toThrow();
    expect(() => parseCurrencyToCents("abc")).toThrow();
    expect(() => parseCurrencyToCents("")).toThrow();
    expect(() => parseCurrencyToCents(Number.NaN)).toThrow();
    expect(() => parseCurrencyToCents(Number.POSITIVE_INFINITY)).toThrow();
  });

  it("supports negative refund amounts only when allowNegative is true", () => {
    expect(parseCurrencyToCents("-15.99", { allowNegative: true })).toBe(-1599);
    expect(parseCurrencyToCents("-$15.99", { allowNegative: true })).toBe(-1599);
    expect(parseCurrencyToCents("$-15.99", { allowNegative: true })).toBe(-1599);
    expect(parseCurrencyToCents("-A$1,234.50", { allowNegative: true })).toBe(-123450);
    expect(parseCurrencyToCents(-42.1, { allowNegative: true })).toBe(-4210);
    expect(() => parseCurrencyToCents("-0.00", { allowNegative: true })).toThrow();
    expect(() => parseCurrencyToCents("--15.99", { allowNegative: true })).toThrow();
    expect(() => parseCurrencyToCents("-$ -5.00", { allowNegative: true })).toThrow();
    expect(() => parseCurrencyToCents("15-99", { allowNegative: true })).toThrow();
  });

  it("rejects absurdly large amounts beyond safe minor-unit cap", () => {
    expect(() => parseCurrencyToCents("1000000000.00")).toThrow();
  });

  it("normalizes Unicode minus (U+2212) and NBSP/narrow NBSP separators", () => {
    expect(parseCurrencyToCents("\u221215.99", { allowNegative: true })).toBe(-1599);
    expect(parseCurrencyToCents("\u2212$15.99", { allowNegative: true })).toBe(-1599);
    expect(parseCurrencyToCents("$\u221215.99", { allowNegative: true })).toBe(-1599);
    expect(() => parseCurrencyToCents("\u221215.99")).toThrow();
    expect(parseCurrencyToCents("AUD\u00A042.90")).toBe(4290);
    expect(parseCurrencyToCents("$1\u00A0234.56")).toBe(123456);
    expect(parseCurrencyToCents("$1\u202F234\u202F567.89")).toBe(123456789);
    expect(() => parseCurrencyToCents("1 2")).toThrow();
  });
});

describe("centsToDecimalNumber", () => {
  it("converts integer minor units to exact two-decimal numbers including refunds", () => {
    expect(centsToDecimalNumber(1999)).toBe(19.99);
    expect(centsToDecimalNumber(-1599)).toBe(-15.99);
    expect(centsToDecimalNumber(5)).toBe(0.05);
    expect(centsToDecimalNumber(12000)).toBe(120);
  });

  it("supports negative sign convention when configured", () => {
    expect(centsToDecimalNumber(1450, "negative")).toBe(-14.5);
    expect(centsToDecimalNumber(-1599, "negative")).toBe(15.99);
  });

  it("throws for non-integer cents", () => {
    expect(() => centsToDecimalNumber(14.5)).toThrow();
  });
});

describe("formatCents", () => {
  it("formats positive expenses and negative refunds clearly", () => {
    expect(formatCents(1450, "AUD", "en-AU")).toContain("14.50");
    expect(formatCents(-1599, "USD", "en-US")).toBe("-$15.99");
    expect(formatCents(123456, "USD", "en-US")).toBe("$1,234.56");
    // Exercise repeated lookups via the bounded Intl.NumberFormat cache.
    expect(formatCents(9900, "USD", "en-US")).toBe("$99.00");
  });
});
