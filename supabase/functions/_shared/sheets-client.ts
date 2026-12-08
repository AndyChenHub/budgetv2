import {
  SHEET_METADATA_TX_KEY,
  centsToDecimalNumber,
  columnLetterToIndex,
  dateToSheetsSerial,
  locateBoundedTableSlot,
  quoteSheetTabName,
  sanitizeSheetText,
  type SheetConfig,
  type SheetTabDescriptor,
} from "./domain.ts";

export interface FoundSheetRow {
  sheetId: number;
  rowIndex: number; // 0-based
  metadataId?: number;
}

export interface RowWriteValues {
  txDate: string;
  description: string;
  categoryType: string;
  amountCents: number;
}

export interface InsertSlotInfo {
  targetRowIndex: number;
  gridRowCount: number;
  insertRowAt: number | null;
}

export interface AtomicInsertParams extends RowWriteValues {
  config: SheetConfig;
  sheetId?: number;
  targetRowIndex: number;
  gridRowCount: number;
  insertRowAt?: number | null;
  syncTag: string;
}

export interface UpdateRowParams extends RowWriteValues {
  config: SheetConfig;
  sheetId?: number;
  rowIndex: number;
}

export interface BatchSliceRequest {
  sheetId: number;
  title: string;
  rangeA1: string;
}

export interface SheetsReadGateway {
  listTabs(spreadsheetId: string): Promise<SheetTabDescriptor[]>;
  listAllAppTaggedRows(
    config: SheetConfig,
    tabs?: ReadonlyArray<SheetTabDescriptor>,
  ): Promise<Map<number, Set<number>>>;
  batchGetColumnSlices(
    spreadsheetId: string,
    requests: ReadonlyArray<BatchSliceRequest>,
  ): Promise<Map<number, unknown[][]>>;
}

export interface SheetsGateway {
  listTabs(spreadsheetId: string): Promise<SheetTabDescriptor[]>;
  findRowsBySyncTag(
    config: SheetConfig,
    syncTag: string,
    tabs?: ReadonlyArray<SheetTabDescriptor>,
  ): Promise<FoundSheetRow[]>;
  getInsertSlot(
    config: SheetConfig,
    target: SheetTabDescriptor,
  ): Promise<InsertSlotInfo>;
  insertRowAtomic(params: AtomicInsertParams): Promise<void>;
  updateRow(params: UpdateRowParams): Promise<void>;
  deleteRow(
    config: SheetConfig,
    sheetId: number,
    rowIndex: number,
    metadataId?: number,
  ): Promise<void>;
}

type ExtendedValue =
  | { stringValue: string }
  | { numberValue: number }
  | Record<string, never>;

export type SheetsBatchRequest = Record<string, unknown>;

function singleCellUpdate(
  sheetId: number,
  rowIndex: number,
  columnIndex: number,
  userEnteredValue: ExtendedValue,
): SheetsBatchRequest {
  return {
    updateCells: {
      start: { sheetId, rowIndex, columnIndex },
      rows: [{ values: [{ userEnteredValue }] }],
      fields: "userEnteredValue",
    },
  };
}

function buildMappedCellUpdates(
  config: SheetConfig,
  sheetId: number,
  rowIndex: number,
  values: RowWriteValues,
): SheetsBatchRequest[] {
  const dateCol = columnLetterToIndex(config.columns.date);
  const txCol = columnLetterToIndex(config.columns.transaction);
  const typeCol = columnLetterToIndex(config.columns.type);
  const amountCol = columnLetterToIndex(config.columns.amount);

  const dateValue: ExtendedValue =
    config.dateMode === "serial"
      ? { numberValue: dateToSheetsSerial(values.txDate) }
      : { stringValue: values.txDate };

  return [
    singleCellUpdate(sheetId, rowIndex, dateCol, dateValue),
    singleCellUpdate(sheetId, rowIndex, txCol, {
      stringValue: sanitizeSheetText(values.description),
    }),
    singleCellUpdate(sheetId, rowIndex, typeCol, {
      stringValue: sanitizeSheetText(values.categoryType),
    }),
    singleCellUpdate(sheetId, rowIndex, amountCol, {
      numberValue: centsToDecimalNumber(values.amountCents, config.amountSign),
    }),
  ];
}

/**
 * Builds a single atomic `spreadsheets:batchUpdate` payload:
 *  1. Inserts a row above `Total` (with `inheritFromBefore: true` so borders,
 *     currency formatting, dropdown validation, and `SUM`/`SUMIF` ranges expand)
 *     when writing into the last blank buffer slot or a full table; OR appends
 *     sheet rows when exceeding `gridRowCount` on open-ended tables.
 *  2. Writes ONLY the 4 mapped individual column cells (never touching formulas
 *     or side notes outside `J:M`).
 *  3. Tags the row with compact Developer Metadata (`"t" = <base36 syncTag>`)
 *     or writes `trackingColumn` in the SAME atomic request.
 */
export function buildAtomicInsertBatchRequest(
  params: AtomicInsertParams,
): SheetsBatchRequest[] {
  const { config, targetRowIndex, gridRowCount, syncTag } = params;
  const sheetId = params.sheetId ?? config.sheetGid;
  const requests: SheetsBatchRequest[] = [];

  if (params.insertRowAt !== undefined && params.insertRowAt !== null) {
    requests.push({
      insertDimension: {
        range: {
          sheetId,
          dimension: "ROWS",
          startIndex: params.insertRowAt,
          endIndex: params.insertRowAt + 1,
        },
        inheritFromBefore: true,
      },
    });
  } else if (targetRowIndex >= gridRowCount) {
    const needed = targetRowIndex - gridRowCount + 25;
    requests.push({
      appendDimension: {
        sheetId,
        dimension: "ROWS",
        length: needed,
      },
    });
  }

  requests.push(...buildMappedCellUpdates(config, sheetId, targetRowIndex, params));

  if (config.trackingMode === "hidden_column" && config.trackingColumn) {
    requests.push(
      singleCellUpdate(
        sheetId,
        targetRowIndex,
        columnLetterToIndex(config.trackingColumn),
        { stringValue: syncTag },
      ),
    );
  } else {
    requests.push({
      createDeveloperMetadata: {
        developerMetadata: {
          metadataKey: SHEET_METADATA_TX_KEY,
          metadataValue: syncTag,
          visibility: "DOCUMENT",
          location: {
            dimensionRange: {
              sheetId,
              dimension: "ROWS",
              startIndex: targetRowIndex,
              endIndex: targetRowIndex + 1,
            },
          },
        },
      },
    });
  }

  return requests;
}

export function buildUpdateRowBatchRequest(
  params: UpdateRowParams,
): SheetsBatchRequest[] {
  const sheetId = params.sheetId ?? params.config.sheetGid;
  return buildMappedCellUpdates(params.config, sheetId, params.rowIndex, params);
}

export function buildClearMappedCellsBatchRequest(
  config: SheetConfig,
  rowIndex: number,
  metadataId?: number,
  sheetIdOverride?: number,
): SheetsBatchRequest[] {
  const sheetId = sheetIdOverride ?? config.sheetGid;
  const cols = [
    columnLetterToIndex(config.columns.date),
    columnLetterToIndex(config.columns.transaction),
    columnLetterToIndex(config.columns.type),
    columnLetterToIndex(config.columns.amount),
  ];
  if (config.trackingMode === "hidden_column" && config.trackingColumn) {
    cols.push(columnLetterToIndex(config.trackingColumn));
  }

  const requests: SheetsBatchRequest[] = cols.map((col) =>
    singleCellUpdate(sheetId, rowIndex, col, {}),
  );

  if (config.trackingMode === "developer_metadata" && metadataId !== undefined) {
    requests.push({
      deleteDeveloperMetadata: {
        dataFilter: {
          developerMetadataLookup: { metadataId },
        },
      },
    });
  }

  return requests;
}

export function buildDeleteRowBatchRequest(
  config: SheetConfig,
  rowIndex: number,
  sheetIdOverride?: number,
): SheetsBatchRequest[] {
  const sheetId = sheetIdOverride ?? config.sheetGid;
  return [
    {
      deleteDimension: {
        range: {
          sheetId,
          dimension: "ROWS",
          startIndex: rowIndex,
          endIndex: rowIndex + 1,
        },
      },
    },
  ];
}

export function createGoogleSheetsGateway(deps: {
  getAccessToken: () => Promise<string>;
  fetchImpl?: typeof fetch;
}): SheetsGateway & SheetsReadGateway {
  const fetchFn = deps.fetchImpl ?? fetch;
  const base = "https://sheets.googleapis.com/v4/spreadsheets";

  async function authedJson<T>(url: string, init: RequestInit): Promise<T> {
    const token = await deps.getAccessToken();
    const res = await fetchFn(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        ...(init.headers ?? {}),
      },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error(`Google Sheets API error (HTTP ${res.status})`);
    }
    return (await res.json()) as T;
  }

  return {
    async listTabs(spreadsheetId) {
      const id = encodeURIComponent(spreadsheetId);
      const meta = await authedJson<{
        sheets?: Array<{
          properties?: {
            sheetId?: number;
            title?: string;
            gridProperties?: { rowCount?: number };
          };
        }>;
      }>(
        `${base}/${id}?fields=sheets(properties(sheetId,title,gridProperties.rowCount))`,
        { method: "GET" },
      );

      return (meta.sheets ?? []).map((s) => ({
        sheetId: s.properties?.sheetId ?? 0,
        title: s.properties?.title ?? "",
        rowCount: s.properties?.gridProperties?.rowCount ?? 1000,
      }));
    },

    async listAllAppTaggedRows(config, tabs) {
      const bySheet = new Map<number, Set<number>>();
      const addRow = (sheetId: number, rowIndex: number) => {
        let set = bySheet.get(sheetId);
        if (!set) {
          set = new Set<number>();
          bySheet.set(sheetId, set);
        }
        set.add(rowIndex);
      };

      if (config.trackingMode === "hidden_column" && config.trackingColumn) {
        columnLetterToIndex(config.trackingColumn);
        const col = config.trackingColumn.trim().toUpperCase();
        const searchTabs =
          config.tabRoutingMode === "monthly_member" && tabs && tabs.length > 0
            ? tabs
            : [{ sheetId: config.sheetGid, title: config.tabName, rowCount: 1000 }];

        const slices = await this.batchGetColumnSlices(
          config.spreadsheetId,
          searchTabs.map((t) => ({
            sheetId: t.sheetId,
            title: t.title,
            rangeA1: `${quoteSheetTabName(t.title)}!${col}1:${col}2500`,
          })),
        );
        for (const [sheetId, rows] of slices.entries()) {
          for (let i = 0; i < rows.length; i += 1) {
            if (String(rows[i]?.[0] ?? "").trim().length > 0) {
              addRow(sheetId, i);
            }
          }
        }
        return bySheet;
      }

      const data = await authedJson<{
        matchedDeveloperMetadata?: Array<{
          developerMetadata?: {
            location?: {
              dimensionRange?: {
                sheetId?: number;
                startIndex?: number;
              };
            };
          };
        }>;
      }>(
        `${base}/${encodeURIComponent(config.spreadsheetId)}/developerMetadata:search`,
        {
          method: "POST",
          body: JSON.stringify({
            dataFilters: [
              {
                developerMetadataLookup: {
                  metadataKey: SHEET_METADATA_TX_KEY,
                  locationType: "ROW",
                },
              },
            ],
          }),
        },
      );

      for (const item of data.matchedDeveloperMetadata ?? []) {
        const dim = item.developerMetadata?.location?.dimensionRange;
        if (!dim) continue;
        addRow(dim.sheetId ?? 0, dim.startIndex ?? 0);
      }
      return bySheet;
    },

    async batchGetColumnSlices(spreadsheetId, requests) {
      const result = new Map<number, unknown[][]>();
      if (requests.length === 0) return result;
      const id = encodeURIComponent(spreadsheetId);
      const CHUNK_SIZE = 12;

      for (let i = 0; i < requests.length; i += CHUNK_SIZE) {
        const chunk = requests.slice(i, i + CHUNK_SIZE);
        const params = new URLSearchParams();
        for (const r of chunk) {
          params.append("ranges", r.rangeA1);
        }
        params.set("valueRenderOption", "UNFORMATTED_VALUE");
        params.set("dateTimeRenderOption", "SERIAL_NUMBER");

        const payload = await authedJson<{
          valueRanges?: Array<{ values?: unknown[][] }>;
        }>(`${base}/${id}/values:batchGet?${params.toString()}`, {
          method: "GET",
        });

        const valueRanges = payload.valueRanges ?? [];
        for (let k = 0; k < chunk.length; k += 1) {
          const reqItem = chunk[k]!;
          result.set(reqItem.sheetId, valueRanges[k]?.values ?? []);
        }
      }
      return result;
    },

    async findRowsBySyncTag(config, syncTag, tabs) {
      if (config.trackingMode === "hidden_column" && config.trackingColumn) {
        columnLetterToIndex(config.trackingColumn);
        const col = config.trackingColumn.trim().toUpperCase();
        const searchTabs =
          config.tabRoutingMode === "monthly_member" && tabs && tabs.length > 0
            ? tabs
            : [{ sheetId: config.sheetGid, title: config.tabName, rowCount: 1000 }];

        const found: FoundSheetRow[] = [];
        for (const tab of searchTabs) {
          const range = encodeURIComponent(
            `${quoteSheetTabName(tab.title)}!${col}:${col}`,
          );
          const data = await authedJson<{ values?: string[][] }>(
            `${base}/${encodeURIComponent(config.spreadsheetId)}/values/${range}`,
            { method: "GET" },
          );
          const rows = data.values ?? [];
          for (let i = 0; i < rows.length; i += 1) {
            if (String(rows[i]?.[0] ?? "").trim() === syncTag) {
              found.push({ sheetId: tab.sheetId, rowIndex: i });
            }
          }
        }
        return found;
      }

      const data = await authedJson<{
        matchedDeveloperMetadata?: Array<{
          developerMetadata?: {
            metadataId?: number;
            location?: {
              dimensionRange?: {
                sheetId?: number;
                startIndex?: number;
              };
            };
          };
        }>;
      }>(
        `${base}/${encodeURIComponent(config.spreadsheetId)}/developerMetadata:search`,
        {
          method: "POST",
          body: JSON.stringify({
            dataFilters: [
              {
                developerMetadataLookup: {
                  metadataKey: SHEET_METADATA_TX_KEY,
                  metadataValue: syncTag,
                  locationType: "ROW",
                },
              },
            ],
          }),
        },
      );

      const matches: FoundSheetRow[] = [];
      for (const item of data.matchedDeveloperMetadata ?? []) {
        const meta = item.developerMetadata;
        const dim = meta?.location?.dimensionRange;
        if (!dim) continue;
        // Proto3 JSON omits integer fields equal to 0 (e.g. default first tab gid=0, row 0).
        const resolvedSheetId = dim.sheetId ?? 0;
        const resolvedStartIndex = dim.startIndex ?? 0;
        if (
          config.tabRoutingMode === "fixed" &&
          resolvedSheetId !== config.sheetGid
        ) {
          continue;
        }
        matches.push({
          sheetId: resolvedSheetId,
          rowIndex: resolvedStartIndex,
          metadataId: meta?.metadataId,
        });
      }
      return matches;
    },

    async getInsertSlot(config, target) {
      const colLetters = [
        config.columns.date,
        config.columns.transaction,
        config.columns.type,
        config.columns.amount,
      ];
      const sorted = colLetters
        .map((letter) => ({ letter, idx: columnLetterToIndex(letter) }))
        .sort((a, b) => a.idx - b.idx);
      const min = sorted[0]!;
      const max = sorted[sorted.length - 1]!;
      const dataColOffsets = sorted.map((c) => c.idx - min.idx);
      const dateColOffset = columnLetterToIndex(config.columns.date) - min.idx;

      const range = encodeURIComponent(
        `${quoteSheetTabName(target.title)}!${min.letter}:${max.letter}`,
      );
      const id = encodeURIComponent(config.spreadsheetId);

      const vals = await authedJson<{ values?: unknown[][] }>(
        `${base}/${id}/values/${range}`,
        { method: "GET" },
      );

      const slot = locateBoundedTableSlot(vals.values ?? [], {
        headerMarker: config.headerMarker,
        footerMarker: config.footerMarker,
        dateColOffset,
        dataColOffsets,
        fallbackHeaderRowCount: config.headerRowCount,
        autoInsertAboveTotal: config.autoInsertAboveTotal,
      });

      return {
        targetRowIndex: slot.targetRowIndex,
        gridRowCount: target.rowCount,
        insertRowAt: slot.insertRowAt,
      };
    },

    async insertRowAtomic(params) {
      const requests = buildAtomicInsertBatchRequest(params);
      await authedJson(
        `${base}/${encodeURIComponent(params.config.spreadsheetId)}:batchUpdate`,
        { method: "POST", body: JSON.stringify({ requests }) },
      );
    },

    async updateRow(params) {
      const requests = buildUpdateRowBatchRequest(params);
      await authedJson(
        `${base}/${encodeURIComponent(params.config.spreadsheetId)}:batchUpdate`,
        { method: "POST", body: JSON.stringify({ requests }) },
      );
    },

    async deleteRow(config, sheetId, rowIndex, metadataId) {
      const requests =
        config.deleteMode === "delete_row"
          ? buildDeleteRowBatchRequest(config, rowIndex, sheetId)
          : buildClearMappedCellsBatchRequest(config, rowIndex, metadataId, sheetId);
      await authedJson(
        `${base}/${encodeURIComponent(config.spreadsheetId)}:batchUpdate`,
        { method: "POST", body: JSON.stringify({ requests }) },
      );
    },
  };
}
