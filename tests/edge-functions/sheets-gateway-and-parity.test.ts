import { describe, expect, it, vi } from "vitest";
import * as shared from "@budget-app/shared";
import * as edge from "../../supabase/functions/_shared/domain";
import { createGoogleSheetsGateway } from "../../supabase/functions/_shared/sheets-client";

vi.mock("jose", () => ({
  importPKCS8: vi.fn(),
  SignJWT: vi.fn(),
}));

import { normalizePrivateKeyPem } from "../../supabase/functions/_shared/google-auth";

const BASE_CONFIG: edge.SheetConfig = {
  spreadsheetId: "sheet-123",
  tabRoutingMode: "monthly_member",
  sheetGid: 1364416681,
  tabName: "budget",
  headerRowCount: 37,
  headerMarker: "DATE",
  footerMarker: "Total",
  autoInsertAboveTotal: true,
  columns: { date: "J", transaction: "K", type: "L", amount: "M" },
  dateMode: "serial",
  amountSign: "positive",
  trackingMode: "developer_metadata",
  deleteMode: "clear_mapped_cells",
  verifiedLayout: true,
};

describe("Edge Function domain parity with @budget-app/shared", () => {
  it("matches currency parsing (incl. refunds), formula sanitizer, columns, dates, sync tags, monthly tabs, and bounded slot", () => {
    for (const raw of ["$14.50", "A$1,234.56", "AUD 42.90", "0.01", 19.99]) {
      expect(edge.parseCurrencyToCents(raw)).toBe(shared.parseCurrencyToCents(raw));
    }
    for (const raw of ["-$15.99", "$-15.99", "-42.50", -19.99]) {
      expect(edge.parseCurrencyToCents(raw, { allowNegative: true })).toBe(
        shared.parseCurrencyToCents(raw, { allowNegative: true }),
      );
    }
    for (const txt of [
      "Woolworths",
      "=CMD()",
      "+1",
      "-2",
      "@X",
      "\t=1",
      "\n=1",
      "\u00A0=1",
      "  =2 ",
    ]) {
      expect(edge.sanitizeSheetText(txt)).toBe(shared.sanitizeSheetText(txt));
    }
    for (const col of ["A", "J", "M", "Z", "AA", "ab"]) {
      expect(edge.columnLetterToIndex(col)).toBe(shared.columnLetterToIndex(col));
    }
    for (const dt of ["1899-12-30", "2000-01-01", "2026-12-08"]) {
      expect(edge.dateToSheetsSerial(dt)).toBe(shared.dateToSheetsSerial(dt));
    }
    for (const seq of [1, 42, 3500, 99999]) {
      expect(edge.encodeSyncTag(seq)).toBe(shared.encodeSyncTag(seq));
    }

    const tabs = [
      { sheetId: 1, title: "Dec26 AQ", rowCount: 200 },
      { sheetId: 2, title: "Dec26AC", rowCount: 200 },
    ];
    expect(edge.resolveMonthlySheetTab(tabs, "2026-12-08", "AC")).toEqual(
      shared.resolveMonthlySheetTab(tabs, "2026-12-08", "AC"),
    );

    const rows = [
      ["DATE", "TRANSACTION", "CATEGORY", "ACTUAL"],
      ["2026-12-01", "Cafe", "DINING OUT", 5],
      ["", "", "", ""],
      ["Total", "", "", 5],
    ];
    expect(
      edge.locateBoundedTableSlot(rows, {
        headerMarker: "DATE",
        footerMarker: "Total",
      }),
    ).toEqual(
      shared.locateBoundedTableSlot(rows, {
        headerMarker: "DATE",
        footerMarker: "Total",
      }),
    );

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
  it("lists tabs handling proto3 omitted sheetId=0", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          sheets: [
            { properties: { title: "Overview", gridProperties: { rowCount: 50 } } },
            { properties: { sheetId: 102, title: "Dec26 AQ", gridProperties: { rowCount: 150 } } },
          ],
        }),
        { status: 200 },
      ),
    );
    const gw = createGoogleSheetsGateway({
      getAccessToken: async () => "tok",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(await gw.listTabs("sheet-123")).toEqual([
      { sheetId: 0, title: "Overview", rowCount: 50 },
      { sheetId: 102, title: "Dec26 AQ", rowCount: 150 },
    ]);
  });

  it("returns all matching developerMetadata rows in monthly_member mode and filters to sheetGid in fixed mode", async () => {
    const body = JSON.stringify({
      matchedDeveloperMetadata: [
        {
          developerMetadata: {
            metadataId: 1,
            location: { dimensionRange: { sheetId: 101, startIndex: 40 } },
          },
        },
        {
          developerMetadata: {
            metadataId: 77,
            location: { dimensionRange: { sheetId: 1364416681, startIndex: 8 } },
          },
        },
      ],
    });
    const fetchMock = vi.fn(async () => new Response(body, { status: 200 }));
    const gw = createGoogleSheetsGateway({
      getAccessToken: async () => "tok",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(await gw.findRowsBySyncTag(BASE_CONFIG, "16")).toHaveLength(2);
    expect(
      await gw.findRowsBySyncTag(
        { ...BASE_CONFIG, tabRoutingMode: "fixed" },
        "16",
      ),
    ).toEqual([{ sheetId: 1364416681, rowIndex: 8, metadataId: 77 }]);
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

    const found = await gw.findRowsBySyncTag(
      { ...BASE_CONFIG, trackingMode: "hidden_column", trackingColumn: "Z" },
      "16",
      [{ sheetId: 102, title: "Dec26 AQ", rowCount: 150 }],
    );
    expect(found).toEqual([{ sheetId: 102, rowIndex: 2 }]);
  });

  it("locates bounded J:M insert slot between DATE header and Total row", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          values: [
            ["CATEGORY", "BUDGET", "ACTUAL", "LEFT"],
            ["Total", 1500, 0, 1500],
            ["DATE", "TRANSACTION", "CATEGORY", "ACTUAL"],
            ["2026-12-01", "Woolworths", "GROCERIES", 42],
            ["", "", "", ""],
            ["", "", "", ""],
            ["Total", "", "", 42],
          ],
        }),
        { status: 200 },
      ),
    );
    const gw = createGoogleSheetsGateway({
      getAccessToken: async () => "tok",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const slot = await gw.getInsertSlot(BASE_CONFIG, {
      sheetId: 102,
      title: "Dec26 AQ",
      rowCount: 150,
    });
    expect(slot).toEqual({
      targetRowIndex: 4,
      gridRowCount: 150,
      insertRowAt: null,
    });
  });

  it("throws status-only error on non-2xx Sheets API response", async () => {
    const fetchMock = vi.fn(async () => new Response("sensitive detail", { status: 429 }));
    const gw = createGoogleSheetsGateway({
      getAccessToken: async () => "tok",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    await expect(
      gw.deleteRow({ ...BASE_CONFIG, deleteMode: "delete_row" }, 102, 3),
    ).rejects.toThrow("HTTP 429");
  });

  it("handles proto3 omitted zero defaults for sheetId=0 and startIndex=0", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          matchedDeveloperMetadata: [
            {
              developerMetadata: {
                metadataId: 5,
                location: { dimensionRange: { endIndex: 1 } },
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
    const found = await gw.findRowsBySyncTag(
      { ...BASE_CONFIG, tabRoutingMode: "fixed", sheetGid: 0 },
      "1",
    );
    expect(found).toEqual([{ sheetId: 0, rowIndex: 0, metadataId: 5 }]);
  });

  it("validates and rejects malformed sheet_config payloads in parseSheetConfig", () => {
    expect(() => edge.parseSheetConfig(null)).toThrow();
    expect(() => edge.parseSheetConfig({ ...BASE_CONFIG, spreadsheetId: "" })).toThrow();
    expect(() => edge.parseSheetConfig({ ...BASE_CONFIG, tabName: "" })).toThrow();
    expect(() => edge.parseSheetConfig({ ...BASE_CONFIG, sheetGid: -1 })).toThrow();
    expect(() => edge.parseSheetConfig({ ...BASE_CONFIG, headerRowCount: 250 })).toThrow();
    expect(() => edge.parseSheetConfig({ ...BASE_CONFIG, columns: null })).toThrow();
    expect(() =>
      edge.parseSheetConfig({
        ...BASE_CONFIG,
        columns: { date: "J", transaction: "J", type: "L", amount: "M" },
      }),
    ).toThrow("duplicate");
    expect(() =>
      edge.parseSheetConfig({
        ...BASE_CONFIG,
        columns: { date: "12", transaction: "K", type: "L", amount: "M" },
      }),
    ).toThrow();
    const hidden = edge.parseSheetConfig({
      ...BASE_CONFIG,
      tabRoutingMode: "fixed",
      headerRowCount: undefined,
      dateMode: "iso_string",
      amountSign: "negative",
      trackingMode: "hidden_column",
      trackingColumn: "z",
      deleteMode: "delete_row",
      verifiedLayout: true,
    });
    expect(hidden.tabRoutingMode).toBe("fixed");
    expect(hidden.headerRowCount).toBe(1);
    expect(hidden.trackingColumn).toBe("Z");
    expect(hidden.dateMode).toBe("iso_string");
    expect(hidden.amountSign).toBe("negative");
    expect(hidden.deleteMode).toBe("delete_row");
  });

  it("normalizes GCP PKCS#8 private keys across quoted, JSON-line, escaped, and wrapped forms", () => {
    const body = "A".repeat(70) + "==";
    const expected = `-----BEGIN PRIVATE KEY-----\n${"A".repeat(64)}\n${"A".repeat(6)}==\n-----END PRIVATE KEY-----\n`;

    expect(
      normalizePrivateKeyPem(
        `"-----BEGIN PRIVATE KEY-----\\n${body.slice(0, 32)}\\n${body.slice(32)}\\n-----END PRIVATE KEY-----\\n",`,
      ),
    ).toBe(expected);

    expect(
      normalizePrivateKeyPem(
        `  "private_key": "-----BEGIN PRIVATE KEY-----\\\\n${body.slice(0, 40)}   ${body.slice(40)}\\\\r\\\\n-----END PRIVATE KEY-----\\\\n", `,
      ),
    ).toBe(expected);

    expect(normalizePrivateKeyPem("not-a-pem")).toBe("not-a-pem");
  });
});
