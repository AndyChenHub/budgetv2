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
      { sheetId: 1, title: "Dec26 AQ", rowCount: 200, index: 15 },
      { sheetId: 3, title: "template AQ", rowCount: 200, index: 16 },
      { sheetId: 2, title: "Dec26AC", rowCount: 200, index: 29 },
      { sheetId: 4, title: " monthly template", rowCount: 200, index: 30 },
    ];
    expect(edge.resolveMonthlySheetTab(tabs, "2026-12-08", "AC")).toEqual(
      shared.resolveMonthlySheetTab(tabs, "2026-12-08", "AC"),
    );
    for (const code of ["AQ", "AC", "JD"]) {
      expect(edge.selectMonthlyTabTemplate(tabs, "2027-01-05", code)).toEqual(
        shared.selectMonthlyTabTemplate(tabs, "2027-01-05", code),
      );
    }
    expect(
      shared.selectMonthlyTabTemplate(tabs, "2027-01-05", "AQ")?.reason,
    ).toBe("member_template");
    expect(
      shared.selectMonthlyTabTemplate(tabs, "2027-01-05", "AC")?.reason,
    ).toBe("member_latest_prior");
    expect(
      shared.selectMonthlyTabTemplate(tabs, "2027-01-05", "JD")?.reason,
    ).toBe("generic_template");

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

    expect(
      edge.findOccupiedBoundedTableRows(rows, {
        headerMarker: "DATE",
        footerMarker: "Total",
      }),
    ).toEqual(
      shared.findOccupiedBoundedTableRows(rows, {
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
      { sheetId: 0, title: "Overview", rowCount: 50, index: 0 },
      { sheetId: 102, title: "Dec26 AQ", rowCount: 150, index: 1 },
    ]);
  });

  it("duplicates monthly tab, clears only copied J:M rows, and strips only new tab developer metadata", async () => {
    const calls: Array<{ url: string; body?: unknown }> = [];
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const parsedBody = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ url, body: parsedBody });
      if (url.endsWith(":batchUpdate") && calls.length === 1) {
        return new Response(
          JSON.stringify({
            replies: [
              {
                duplicateSheet: {
                  properties: {
                    sheetId: 9001,
                    title: "Jan27 AC",
                    index: 30,
                    gridProperties: { rowCount: 150 },
                  },
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes("/values/")) {
        return new Response(
          JSON.stringify({
            values: [
              ["DATE", "TRANSACTION", "CATEGORY", "ACTUAL"],
              [46357, "Old Dec Coffee", "DINING OUT", 6.5],
              ["", "", "", ""],
              ["Total", "", "", 6.5],
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes("developerMetadata:search")) {
        return new Response(
          JSON.stringify({
            matchedDeveloperMetadata: [
              {
                developerMetadata: {
                  metadataId: 111, // belongs to source Dec26AC (202) — MUST NOT DELETE!
                  location: { dimensionRange: { sheetId: 202, startIndex: 1 } },
                },
              },
              {
                developerMetadata: {
                  metadataId: 222, // copied onto new Jan27 AC (9001) — MUST DELETE!
                  location: { dimensionRange: { sheetId: 9001, startIndex: 1 } },
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ replies: [] }), { status: 200 });
    });

    const gw = createGoogleSheetsGateway({
      getAccessToken: async () => "tok",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const created = await gw.duplicateMonthlyTab!({
      config: BASE_CONFIG,
      sourceTab: { sheetId: 202, title: "Dec26AC", rowCount: 150, index: 29 },
      newTitle: "Jan27 AC",
      insertSheetIndex: 30,
    });

    expect(created).toEqual({
      sheetId: 9001,
      title: "Jan27 AC",
      rowCount: 150,
      index: 30,
    });
    const cleanupCall = calls[calls.length - 1]!.body as {
      requests: Array<Record<string, unknown>>;
    };
    const deletedMeta = cleanupCall.requests.filter((r) => "deleteDeveloperMetadata" in r);
    expect(deletedMeta).toEqual([
      {
        deleteDeveloperMetadata: {
          dataFilter: { developerMetadataLookup: { metadataId: 222 } },
        },
      },
    ]);
    const clearedCells = cleanupCall.requests.filter((r) => "updateCells" in r);
    expect(clearedCells).toHaveLength(4); // only row 1 (J:M), never header (0) or Total (3)
  });

  it("rolls back newly duplicated tab via deleteSheet if post-duplicate cleanup fails", async () => {
    const batchBodies: Array<Record<string, unknown>> = [];
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith(":batchUpdate")) {
        const parsed = JSON.parse(String(init?.body)) as Record<string, unknown>;
        batchBodies.push(parsed);
        if (batchBodies.length === 1) {
          return new Response(
            JSON.stringify({
              replies: [
                {
                  duplicateSheet: {
                    properties: {
                      sheetId: 9002,
                      title: "Jan27 AC",
                      index: 30,
                      gridProperties: { rowCount: 150 },
                    },
                  },
                },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ replies: [] }), { status: 200 });
      }
      if (url.includes("/values/")) {
        return new Response("rate limited", { status: 429 });
      }
      return new Response(JSON.stringify({ matchedDeveloperMetadata: [] }), {
        status: 200,
      });
    });

    const gw = createGoogleSheetsGateway({
      getAccessToken: async () => "tok",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    await expect(
      gw.duplicateMonthlyTab!({
        config: BASE_CONFIG,
        sourceTab: { sheetId: 202, title: "Dec26AC", rowCount: 150, index: 29 },
        newTitle: "Jan27 AC",
        insertSheetIndex: 30,
      }),
    ).rejects.toThrow("HTTP 429");

    expect(batchBodies).toHaveLength(2);
    expect(batchBodies[1]).toEqual({
      requests: [{ deleteSheet: { sheetId: 9002 } }],
    });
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
