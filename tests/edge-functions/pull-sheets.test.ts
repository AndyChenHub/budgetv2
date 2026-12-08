import { describe, expect, it, vi } from "vitest";
import {
  dateToSheetsSerial,
  parseMonthlyTabTitle as sharedParseMonthlyTabTitle,
  sheetsSerialToDate as sharedSheetsSerialToDate,
} from "@budget-app/shared";
import {
  extractBoundedTableRows,
  parseMonthlyTabTitle,
  parseSheetAmountToCents,
  parseSheetDateCell,
  sheetsSerialToDate,
  type SheetConfig,
} from "../../supabase/functions/_shared/domain.ts";
import {
  createPullHandler,
  type PullRepository,
  type ReconcileRowPayload,
} from "../../supabase/functions/_shared/pull-handler.ts";
import {
  createGoogleSheetsGateway,
  type SheetsReadGateway,
} from "../../supabase/functions/_shared/sheets-client.ts";

const HH_ID = "00000000-0000-4000-8000-000000000001";
const ANNIE_ID = "00000000-0000-4000-8000-000000000010";
const ANDREW_ID = "00000000-0000-4000-8000-000000000011";

const BASE_CONFIG: SheetConfig = {
  spreadsheetId: "sheet-123",
  tabRoutingMode: "monthly_member",
  sheetGid: 1,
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

const CATEGORIES = [
  "SHOPPING",
  "GROCERIES",
  "DINING OUT",
  "ENTERTAINMENT",
  "TRAVEL",
  "PERSONAL CARE",
  "AUTO",
  "UNCATEGORISED",
];

describe("Sheet parsing helpers & parity with @budget-app/shared", () => {
  it("round-trips Google Sheets date serial numbers accurately", () => {
    const serial = dateToSheetsSerial("2026-12-08");
    expect(sheetsSerialToDate(serial)).toBe("2026-12-08");
    expect(sharedSheetsSerialToDate(serial)).toBe("2026-12-08");
    expect(sheetsSerialToDate(serial + 0.75)).toBe("2026-12-08");
    expect(() => sheetsSerialToDate(0)).toThrow();
    expect(() => sharedSheetsSerialToDate(Number.NaN)).toThrow();
  });

  it("parses monthly member tab titles across spaced and unspaced conventions", () => {
    const cases: Array<[string, string | null, string | null]> = [
      ["Jan26 AQ", "2026-01", "aq"],
      ["Dec26AC", "2026-12", "ac"],
      ["Sep26AC", "2026-09", "ac"],
      ["Sept2025 AC", "2025-09", "ac"],
      ["SUMMARY", null, null],
      ["template AQ", null, null],
      [" monthly template", null, null],
      ["Annie >", null, null],
    ];
    for (const [title, expectedMonth, expectedCode] of cases) {
      const a = parseMonthlyTabTitle(title);
      const b = sharedParseMonthlyTabTitle(title);
      expect(a).toEqual(b);
      expect(a?.monthKey ?? null).toBe(expectedMonth);
      expect(a?.sheetCodeNorm ?? null).toBe(expectedCode);
    }
  });

  it("parses serial, ISO, AU slash, short slash, day-month text, and blank date cells", () => {
    const serial = dateToSheetsSerial("2026-07-19");
    expect(parseSheetDateCell(serial, 2026, 7)).toBe("2026-07-19");
    expect(parseSheetDateCell(String(serial), 2026, 7)).toBe("2026-07-19");
    expect(parseSheetDateCell("2026-07-15", 2026, 7)).toBe("2026-07-15");
    expect(parseSheetDateCell("14/07/2026", 2026, 7)).toBe("2026-07-14");
    expect(parseSheetDateCell("14/7/26", 2026, 7)).toBe("2026-07-14");
    expect(parseSheetDateCell("07/22/2026", 2026, 7)).toBe("2026-07-22");
    expect(parseSheetDateCell("9/7", 2026, 7)).toBe("2026-07-09");
    expect(parseSheetDateCell("5 Jul", 2026, 7)).toBe("2026-07-05");
    expect(parseSheetDateCell("05-Jul-26", 2026, 7)).toBe("2026-07-05");
    expect(parseSheetDateCell("", 2026, 7)).toBe("2026-07-01");
    expect(parseSheetDateCell(null, 2026, 7)).toBe("2026-07-01");
  });

  it("parses numeric, string, negative refund, accounting paren, and inverted-sign amounts", () => {
    expect(parseSheetAmountToCents(42.5)).toBe(4250);
    expect(parseSheetAmountToCents(-15.99)).toBe(-1599);
    expect(parseSheetAmountToCents(0)).toBeNull();
    expect(parseSheetAmountToCents("$1,234.56")).toBe(123456);
    expect(parseSheetAmountToCents("($15.00)")).toBe(-1500);
    expect(parseSheetAmountToCents("$-")).toBeNull();
    expect(parseSheetAmountToCents(25, "negative")).toBe(-2500);
    expect(parseSheetAmountToCents(-25, "negative")).toBe(2500);
  });

  it("extracts rows bounded by DATE and Total while skipping app-tagged rows", () => {
    const raw: unknown[][] = [
      ["Summary header"],
      ["DATE", "TRANSACTION", "CATEGORY", "ACTUAL"],
      [dateToSheetsSerial("2026-06-02"), "Local Grocer", "groceries", 82.4],
      [dateToSheetsSerial("2026-06-03"), "App Synced Row", "AUTO", 50],
      ["", "", "", ""],
      [dateToSheetsSerial("2026-06-05"), "Store Credit", "SHOPPING", -12.5],
      [dateToSheetsSerial("2026-06-06"), "", "", 10],
      ["Total", "", "", 129.9],
      [dateToSheetsSerial("2026-06-30"), "Below Total Noise", "AUTO", 999],
    ];
    const res = extractBoundedTableRows(raw, {
      headerMarker: "DATE",
      footerMarker: "Total",
      dateOffset: 0,
      txOffset: 1,
      typeOffset: 2,
      amountOffset: 3,
      fallbackYear: 2026,
      fallbackMonth: 6,
      categories: CATEGORIES,
      skipRowIndices: new Set([3]),
    });
    expect(res.foundHeader).toBe(true);
    expect(res.skippedAppTagged).toBe(1);
    expect(res.rows).toEqual([
      {
        rowIndex: 2,
        txDate: "2026-06-02",
        description: "Local Grocer",
        categoryType: "GROCERIES",
        amountCents: 8240,
      },
      {
        rowIndex: 5,
        txDate: "2026-06-05",
        description: "Store Credit",
        categoryType: "SHOPPING",
        amountCents: -1250,
      },
      {
        rowIndex: 6,
        txDate: "2026-06-06",
        description: "UNCATEGORISED",
        categoryType: "UNCATEGORISED",
        amountCents: 1000,
      },
    ]);
  });
});

describe("pull-sheets Edge Function handler", () => {
  function makeDeps() {
    const reconciledCalls: Array<{
      memberId: string;
      sheetGid: number;
      tabTitle: string;
      rows: ReconcileRowPayload[];
    }> = [];

    const repo: PullRepository = {
      async getHousehold(id) {
        if (id !== HH_ID) return null;
        return { id: HH_ID, categories: CATEGORIES, sheetConfig: BASE_CONFIG };
      },
      async listActiveMembers() {
        return [
          { id: ANNIE_ID, sheetCode: "AQ", isActive: true },
          { id: ANDREW_ID, sheetCode: "AC", isActive: true },
        ];
      },
      async reconcileTab(params) {
        reconciledCalls.push({
          memberId: params.memberId,
          sheetGid: params.sheetGid,
          tabTitle: params.tabTitle,
          rows: params.rows,
        });
        return {
          inserted: params.rows.length,
          restored: 0,
          removed: 0,
          active: params.rows.length,
        };
      },
    };

    const sheets: SheetsReadGateway = {
      async listTabs() {
        return [
          { sheetId: 1, title: "SUMMARY", rowCount: 100 },
          { sheetId: 2, title: "template AQ", rowCount: 100 },
          { sheetId: 10, title: "Jan26 AQ", rowCount: 100 },
          { sheetId: 11, title: "Jan26 AC", rowCount: 100 },
          { sheetId: 12, title: "Feb26AC", rowCount: 100 },
        ];
      },
      async listAllAppTaggedRows() {
        return new Map([[11, new Set([2])]]);
      },
      async batchGetColumnSlices() {
        return new Map<number, unknown[][]>([
          [
            10,
            [
              ["DATE", "TRANSACTION", "CATEGORY", "ACTUAL"],
              [dateToSheetsSerial("2026-01-04"), "Corner Cafe", "DINING OUT", 5.5],
              // Identical second coffee same day must produce a distinct dedupe_key!
              [dateToSheetsSerial("2026-01-04"), "Corner Cafe", "DINING OUT", 5.5],
              ["Total", "", "", 11],
            ],
          ],
          [
            11,
            [
              ["Banner"],
              ["DATE", "TRANSACTION", "CATEGORY", "ACTUAL"],
              [dateToSheetsSerial("2026-01-08"), "Already App Synced", "AUTO", 60],
              [dateToSheetsSerial("2026-01-09"), "Fuel", "AUTO", 72.1],
              ["Total", "", "", 132.1],
            ],
          ],
          [
            12,
            // Missing header marker -> skipped safely without calling reconcileTab!
            [["Blank sheet"]],
          ],
        ]);
      },
    };

    const handler = createPullHandler({
      syncSecret: "secret-worker-token",
      resolveMemberHouseholdByJwt: async (jwt) =>
        jwt === "valid-andrew-jwt" ? HH_ID : null,
      repo,
      sheets,
    });

    return { handler, reconciledCalls };
  }

  it("handles CORS preflight and rejects unauthorized / cross-household requests", async () => {
    const { handler } = makeDeps();

    const opt = await handler(new Request("https://x.test/pull-sheets", { method: "OPTIONS" }));
    expect(opt.status).toBe(200);

    const noAuth = await handler(
      new Request("https://x.test/pull-sheets", {
        method: "POST",
        body: "{bad-json",
      }),
    );
    expect(noAuth.status).toBe(401);

    const badJwt = await handler(
      new Request("https://x.test/pull-sheets", {
        method: "POST",
        headers: { Authorization: "Bearer invalid-jwt" },
      }),
    );
    expect(badJwt.status).toBe(403);

    const wrongHh = await handler(
      new Request("https://x.test/pull-sheets", {
        method: "POST",
        headers: {
          Authorization: "Bearer valid-andrew-jwt",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ householdId: "00000000-0000-4000-8000-000000000999" }),
      }),
    );
    expect(wrongHh.status).toBe(403);
  });

  it("pulls matching monthly tabs, deduplicates identical same-day rows by occurrence, skips app-tagged rows, and never wipes headerless tabs", async () => {
    const { handler, reconciledCalls } = makeDeps();
    const res = await handler(
      new Request("https://x.test/pull-sheets", {
        method: "POST",
        headers: { Authorization: "Bearer valid-andrew-jwt" },
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      tabsScanned: number;
      tabsSkipped: number;
      months: string[];
      inserted: number;
      skippedAppTagged: number;
      warnings: string[];
    };
    expect(body.tabsScanned).toBe(2);
    expect(body.tabsSkipped).toBe(1);
    expect(body.months).toEqual(["2026-01"]);
    expect(body.inserted).toBe(3);
    expect(body.skippedAppTagged).toBe(1);
    expect(body.warnings[0]).toContain("Feb26AC");

    // Verify Annie's two identical coffees get distinct deterministic dedupe_keys.
    const annieCall = reconciledCalls.find((c) => c.memberId === ANNIE_ID)!;
    expect(annieCall.rows).toHaveLength(2);
    expect(annieCall.rows[0]!.dedupe_key).not.toBe(annieCall.rows[1]!.dedupe_key);

    // Running again yields identical dedupe keys (idempotent across row shifts!).
    const secondRes = await handler(
      new Request("https://x.test/pull-sheets", {
        method: "POST",
        headers: {
          "X-Sync-Secret": "secret-worker-token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ householdId: HH_ID, months: ["2026-01"] }),
      }),
    );
    expect(secondRes.status).toBe(200);
    const annieSecond = reconciledCalls.filter((c) => c.memberId === ANNIE_ID)[1]!;
    expect(annieSecond.rows.map((r) => r.dedupe_key)).toEqual(
      annieCall.rows.map((r) => r.dedupe_key),
    );
  });

  it("enforces per-household cooldown for rapid JWT pulls and uses bounded J1:M2500 ranges", async () => {
    const requestedRanges: string[] = [];
    let clock = 10_000;
    const handler = createPullHandler({
      syncSecret: "secret-worker-token",
      resolveMemberHouseholdByJwt: async () => HH_ID,
      cooldownMs: 8_000,
      nowMs: () => clock,
      repo: {
        async getHousehold() {
          return { id: HH_ID, categories: CATEGORIES, sheetConfig: BASE_CONFIG };
        },
        async listActiveMembers() {
          return [{ id: ANDREW_ID, sheetCode: "AC", isActive: true }];
        },
        async reconcileTab() {
          return { inserted: 0, restored: 0, removed: 0, active: 0 };
        },
      },
      sheets: {
        async listTabs() {
          return [{ sheetId: 11, title: "Dec26AC", rowCount: 100 }];
        },
        async listAllAppTaggedRows() {
          return new Map();
        },
        async batchGetColumnSlices(_id, reqs) {
          for (const r of reqs) requestedRanges.push(r.rangeA1);
          return new Map([[11, [["DATE", "TRANSACTION", "CATEGORY", "ACTUAL"]]]]);
        },
      },
    });

    const first = await handler(
      new Request("https://x.test/pull-sheets", {
        method: "POST",
        headers: { Authorization: "Bearer ok" },
      }),
    );
    expect(first.status).toBe(200);
    expect(requestedRanges).toEqual(["'Dec26AC'!J1:M2500"]);

    clock += 2_000;
    const throttled = await handler(
      new Request("https://x.test/pull-sheets", {
        method: "POST",
        headers: { Authorization: "Bearer ok" },
      }),
    );
    expect(throttled.status).toBe(429);

    clock += 7_000;
    const allowed = await handler(
      new Request("https://x.test/pull-sheets", {
        method: "POST",
        headers: { Authorization: "Bearer ok" },
      }),
    );
    expect(allowed.status).toBe(200);
  });

  it("Google Sheets gateway chunks batchGet with UNFORMATTED_VALUE + SERIAL_NUMBER and parses developerMetadata", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("developerMetadata:search")) {
        return new Response(
          JSON.stringify({
            matchedDeveloperMetadata: [
              {
                developerMetadata: {
                  location: { dimensionRange: { sheetId: 11, startIndex: 42 } },
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          valueRanges: [{ values: [["DATE", "TRANSACTION", "CATEGORY", "ACTUAL"]] }],
        }),
        { status: 200 },
      );
    });

    const gw = createGoogleSheetsGateway({
      getAccessToken: async () => "tok",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const tagged = await gw.listAllAppTaggedRows(BASE_CONFIG);
    expect(tagged.get(11)?.has(42)).toBe(true);

    const slices = await gw.batchGetColumnSlices("sheet-123", [
      { sheetId: 11, title: "Jan26 AC", rangeA1: "'Jan26 AC'!J:M" },
    ]);
    expect(slices.get(11)?.[0]).toEqual(["DATE", "TRANSACTION", "CATEGORY", "ACTUAL"]);
    const calledUrl = String(fetchMock.mock.calls[1]?.[0]);
    expect(calledUrl).toContain("valueRenderOption=UNFORMATTED_VALUE");
    expect(calledUrl).toContain("dateTimeRenderOption=SERIAL_NUMBER");
  });
});
