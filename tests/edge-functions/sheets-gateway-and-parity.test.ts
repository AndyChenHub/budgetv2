import { describe, expect, it, vi } from "vitest";
import * as shared from "@budget-app/shared";
import * as edge from "../../supabase/functions/_shared/domain";
import { createGoogleSheetsGateway } from "../../supabase/functions/_shared/sheets-client";

const BASE_CONFIG: edge.SheetConfig = {
  spreadsheetId: "sheet-123",
  sheetGid: 1364416681,
  tabName: "budget",
  headerRowCount: 1,
  columns: { date: "A", transaction: "B", type: "C", amount: "D" },
  dateMode: "serial",
  amountSign: "positive",
  trackingMode: "developer_metadata",
  deleteMode: "clear_mapped_cells",
  verifiedLayout: true,
};

describe("Edge Function domain parity with @budget-app/shared", () => {
  it("matches parseCurrencyToCents, sanitizeSheetText, columnLetterToIndex, dateToSheetsSerial, encodeSyncTag, and dedupe", () => {
    for (const raw of ["$14.50", "A$1,234.56", "AUD 42.90", "0.01", 19.99]) {
      expect(edge.parseCurrencyToCents(raw)).toBe(shared.parseCurrencyToCents(raw));
    }
    for (const txt of ["Woolworths", "=CMD()", "+1", "-2", "@X", "\t=1", "  =2 "]) {
      expect(edge.sanitizeSheetText(txt)).toBe(shared.sanitizeSheetText(txt));
    }
    for (const col of ["A", "D", "Z", "AA", "ab"]) {
      expect(edge.columnLetterToIndex(col)).toBe(shared.columnLetterToIndex(col));
    }
    for (const dt of ["1899-12-30", "2000-01-01", "2026-12-08"]) {
      expect(edge.dateToSheetsSerial(dt)).toBe(shared.dateToSheetsSerial(dt));
    }
    for (const seq of [1, 42, 3500, 99999]) {
      expect(edge.encodeSyncTag(seq)).toBe(shared.encodeSyncTag(seq));
    }
    const input = {
      memberId: "m-1",
      cardLabel: "Visa",
      amountCents: 1450,
      merchant: "Cafe Luna",
      occurredAt: "2026-12-08T00:30:00+11:00",
    };
    expect(edge.buildIngestDedupeInput(input)).toBe(
      shared.buildIngestDedupeInput(input),
    );
  });
});

describe("createGoogleSheetsGateway HTTP contract", () => {
  it("finds matching row via developerMetadata:search scoped to sheetGid", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          matchedDeveloperMetadata: [
            {
              developerMetadata: {
                metadataId: 1,
                location: { dimensionRange: { sheetId: 999, startIndex: 2 } },
              },
            },
            {
              developerMetadata: {
                metadataId: 77,
                location: { dimensionRange: { sheetId: 1364416681, startIndex: 8 } },
              },
            },
          ],
        }),
        { status: 200 },
      ),
    );
    const gw = createGoogleSheetsGateway({
      getAccessToken: async () => "tok",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const found = await gw.findRowBySyncTag(BASE_CONFIG, "16");
    expect(found).toEqual({ rowIndex: 8, metadataId: 77 });
  });

  it("finds matching row via hidden_column mode", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({ values: [["sync_tag"], ["a"], ["16"], ["17"]] }),
        { status: 200 },
      ),
    );
    const gw = createGoogleSheetsGateway({
      getAccessToken: async () => "tok",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const found = await gw.findRowBySyncTag(
      { ...BASE_CONFIG, trackingMode: "hidden_column", trackingColumn: "Z" },
      "16",
    );
    expect(found).toEqual({ rowIndex: 2 });
  });

  it("computes next empty row ignoring unmapped intermediate formula columns", async () => {
    const nonAdj: edge.SheetConfig = {
      ...BASE_CONFIG,
      columns: { date: "A", transaction: "C", type: "E", amount: "G" },
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            sheets: [
              { properties: { sheetId: 1364416681, gridProperties: { rowCount: 500 } } },
            ],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            values: [
              ["Date", "Formula", "Tx", "Formula", "Type", "Formula", "Amount"],
              ["2026-12-01", "x", "Cafe", "x", "Dining", "x", 5],
              // Pre-filled formula in column B (offset 1) only — mapped cols blank!
              ["", "0.00", "", "", "", "", ""],
            ],
          }),
          { status: 200 },
        ),
      );
    const gw = createGoogleSheetsGateway({
      getAccessToken: async () => "tok",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const info = await gw.getNextEmptyRowAndGridSize(nonAdj);
    expect(info).toEqual({ nextRowIndex: 2, gridRowCount: 500 });
  });

  it("throws informative error on non-2xx Sheets API response", async () => {
    const fetchMock = vi.fn(async () => new Response("rate limited", { status: 429 }));
    const gw = createGoogleSheetsGateway({
      getAccessToken: async () => "tok",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    await expect(
      gw.deleteRow({ ...BASE_CONFIG, deleteMode: "delete_row" }, 3),
    ).rejects.toThrow("429");
  });
});
