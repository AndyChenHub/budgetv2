import { describe, expect, it } from "vitest";
import { parseBankStatementText } from "@budget-app/shared";
import {
  MAX_ITEMS_PER_PAGE,
  MAX_LINE_CHARS,
  classifyPdfError,
  groupPdfTextItemsToLines,
  hasPdfMagicHeader,
  isLikelyScannedPdf,
  type PositionedPdfTextItem,
} from "../supabase/functions/_shared/pdf-lines";

describe("pdf-lines helpers", () => {
  it("validates %PDF- magic headers", () => {
    expect(hasPdfMagicHeader(new TextEncoder().encode("%PDF-1.7\n"))).toBe(true);
    expect(hasPdfMagicHeader(new TextEncoder().encode("Date,Desc,Amt"))).toBe(false);
    expect(hasPdfMagicHeader(new Uint8Array([0x25, 0x50]))).toBe(false);
  });

  it("detects scanned PDFs with minimal extracted alphanumeric text", () => {
    expect(isLikelyScannedPdf([])).toBe(true);
    expect(isLikelyScannedPdf(["Page 1"])).toBe(true);
    expect(
      isLikelyScannedPdf(["01 Dec 2026 Corner Coffee 5.50"]),
    ).toBe(false);
  });

  it("reconstructs lines top-to-bottom and tags split Debit/Credit columns across pages", () => {
    const page1: PositionedPdfTextItem[] = [
      { str: "Statement Period: 01 Dec 2026 - 31 Dec 2026", x: 40, y: 760, width: 220, height: 10 },
      { str: "Date", x: 40, y: 720, width: 28, height: 10 },
      { str: "Description", x: 110, y: 720, width: 60, height: 10 },
      { str: "Debit", x: 340, y: 720, width: 32, height: 10 },
      { str: "Credit", x: 420, y: 720, width: 34, height: 10 },
      { str: "Balance", x: 500, y: 720, width: 42, height: 10 },
      { str: "03 Dec", x: 40, y: 700, width: 34, height: 10 },
      { str: "CORNER", x: 110, y: 700, width: 44, height: 10 },
      { str: "BAKERY", x: 158, y: 700, width: 42, height: 10 },
      { str: "12.40", x: 342, y: 700, width: 30, height: 10 },
      { str: "987.60", x: 504, y: 700, width: 38, height: 10 },
    ];
    const page2: PositionedPdfTextItem[] = [
      { str: "05 Dec", x: 40, y: 720, width: 34, height: 10 },
      { str: "REFUND", x: 110, y: 720, width: 42, height: 10 },
      { str: "30.00", x: 424, y: 720, width: 30, height: 10 },
      { str: "1,017.60", x: 496, y: 720, width: 46, height: 10 },
    ];

    const g1 = groupPdfTextItemsToLines(page1, null);
    expect(g1.anchors).not.toBeNull();
    const g2 = groupPdfTextItemsToLines(page2, g1.anchors);

    const parsed = parseBankStatementText([...g1.lines, ...g2.lines].join("\n"), {
      formatHint: "text",
    });
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows[0]).toMatchObject({
      txDate: "2026-12-03",
      description: "CORNER BAKERY",
      amountCents: 1240,
    });
    expect(parsed.rows[1]).toMatchObject({
      txDate: "2026-12-05",
      description: "REFUND",
      amountCents: -3000,
    });
  });

  it("classifies password, invalid, and unexpected PDF errors safely", () => {
    expect(classifyPdfError({ name: "PasswordException", message: "No password given" })).toMatchObject({
      status: 422,
      code: "PASSWORD_REQUIRED",
    });
    expect(classifyPdfError({ name: "InvalidPDFException", message: "bad xref" })).toMatchObject({
      status: 400,
      code: "INVALID_PDF",
    });
    const unknown = classifyPdfError(new Error("sensitive line text 1234"));
    expect(unknown.status).toBe(500);
    expect(unknown.code).toBe("PARSE_FAILED");
    expect(unknown.message).not.toContain("sensitive");
  });

  it("skips split-column amount regex tagging for cells longer than 40 chars and caps line length / item count", () => {
    const longCell = `AUD ${"9".repeat(50)}.00`;
    const items: PositionedPdfTextItem[] = [
      { str: "Date", x: 40, y: 720, width: 28, height: 10 },
      { str: "Debit", x: 340, y: 720, width: 32, height: 10 },
      { str: "Credit", x: 420, y: 720, width: 34, height: 10 },
      { str: "03 Dec", x: 40, y: 700, width: 34, height: 10 },
      { str: longCell, x: 340, y: 700, width: 32, height: 10 },
      { str: "X".repeat(MAX_LINE_CHARS + 200), x: 40, y: 680, width: 400, height: 10 },
    ];
    const grouped = groupPdfTextItemsToLines(items, null);
    expect(grouped.lines[1]).not.toContain(" DR");
    expect(grouped.lines[1]).not.toContain(" CR");
    expect(grouped.lines[2]?.length).toBe(MAX_LINE_CHARS);
    expect(MAX_ITEMS_PER_PAGE).toBe(5_000);
  });
});
