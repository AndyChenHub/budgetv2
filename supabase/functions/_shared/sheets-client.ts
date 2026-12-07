import {
  SHEET_METADATA_TX_KEY,
  centsToDecimalNumber,
  columnLetterToIndex,
  dateToSheetsSerial,
  quoteSheetTabName,
  sanitizeSheetText,
  type SheetConfig,
} from "./domain.ts";

export interface FoundSheetRow {
  rowIndex: number; // 0-based
  metadataId?: number;
}

export interface RowWriteValues {
  txDate: string;
  description: string;
  categoryType: string;
  amountCents: number;
}

export interface AtomicInsertParams extends RowWriteValues {
  config: SheetConfig;
  targetRowIndex: number;
  gridRowCount: number;
  syncTag: string;
}

export interface UpdateRowParams extends RowWriteValues {
  config: SheetConfig;
  rowIndex: number;
}

export interface SheetsGateway {
  findRowBySyncTag(config: SheetConfig, syncTag: string): Promise<FoundSheetRow | null>;
  getNextEmptyRowAndGridSize(
    config: SheetConfig,
  ): Promise<{ nextRowIndex: number; gridRowCount: number }>;
  insertRowAtomic(params: AtomicInsertParams): Promise<void>;
  updateRow(params: UpdateRowParams): Promise<void>;
  deleteRow(config: SheetConfig, rowIndex: number, metadataId?: number): Promise<void>;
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
    singleCellUpdate(config.sheetGid, rowIndex, dateCol, dateValue),
    singleCellUpdate(config.sheetGid, rowIndex, txCol, {
      stringValue: sanitizeSheetText(values.description),
    }),
    singleCellUpdate(config.sheetGid, rowIndex, typeCol, {
      stringValue: sanitizeSheetText(values.categoryType),
    }),
    singleCellUpdate(config.sheetGid, rowIndex, amountCol, {
      numberValue: centsToDecimalNumber(values.amountCents, config.amountSign),
    }),
  ];
}

/**
 * Builds a single atomic `spreadsheets:batchUpdate` payload writing ONLY the
 * mapped columns (leaving adjacent/intermediate formulas untouched) AND
 * tagging the row with `syncTag` so crash retries cannot duplicate rows.
 */
export function buildAtomicInsertBatchRequest(
  params: AtomicInsertParams,
): SheetsBatchRequest[] {
  const { config, targetRowIndex, gridRowCount, syncTag } = params;
  const requests: SheetsBatchRequest[] = [];

  if (targetRowIndex >= gridRowCount) {
    const needed = targetRowIndex - gridRowCount + 25;
    requests.push({
      appendDimension: {
        sheetId: config.sheetGid,
        dimension: "ROWS",
        length: needed,
      },
    });
  }

  requests.push(...buildMappedCellUpdates(config, targetRowIndex, params));

  if (config.trackingMode === "hidden_column" && config.trackingColumn) {
    requests.push(
      singleCellUpdate(
        config.sheetGid,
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
              sheetId: config.sheetGid,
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
  return buildMappedCellUpdates(params.config, params.rowIndex, params);
}

export function buildClearMappedCellsBatchRequest(
  config: SheetConfig,
  rowIndex: number,
  metadataId?: number,
): SheetsBatchRequest[] {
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
    singleCellUpdate(config.sheetGid, rowIndex, col, {}),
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
): SheetsBatchRequest[] {
  return [
    {
      deleteDimension: {
        range: {
          sheetId: config.sheetGid,
          dimension: "ROWS",
          startIndex: rowIndex,
          endIndex: rowIndex + 1,
        },
      },
    },
  ];
}

/** Returns the first 0-based row index `>= headerRowCount` where all inspected cells are blank. */
export function findNextEmptyRowIndex(
  rows: ReadonlyArray<ReadonlyArray<unknown>>,
  headerRowCount: number,
  relativeColOffsets?: ReadonlyArray<number>,
): number {
  let lastOccupied = headerRowCount - 1;
  for (let i = headerRowCount; i < rows.length; i += 1) {
    const row = rows[i] ?? [];
    const cellsToCheck = relativeColOffsets
      ? relativeColOffsets.map((offset) => row[offset])
      : row;
    const hasValue = cellsToCheck.some(
      (cell) => cell !== undefined && cell !== null && String(cell).trim() !== "",
    );
    if (hasValue) {
      lastOccupied = i;
    }
  }
  return lastOccupied + 1;
}

export function createGoogleSheetsGateway(deps: {
  getAccessToken: () => Promise<string>;
  fetchImpl?: typeof fetch;
}): SheetsGateway {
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
    async findRowBySyncTag(config, syncTag) {
      if (config.trackingMode === "hidden_column" && config.trackingColumn) {
        // Validate trackingColumn as an A1 column letter before interpolating into range.
        columnLetterToIndex(config.trackingColumn);
        const col = config.trackingColumn.trim().toUpperCase();
        const range = encodeURIComponent(
          `${quoteSheetTabName(config.tabName)}!${col}:${col}`,
        );
        const data = await authedJson<{ values?: string[][] }>(
          `${base}/${encodeURIComponent(config.spreadsheetId)}/values/${range}`,
          { method: "GET" },
        );
        const rows = data.values ?? [];
        for (let i = config.headerRowCount; i < rows.length; i += 1) {
          if (String(rows[i]?.[0] ?? "").trim() === syncTag) {
            return { rowIndex: i };
          }
        }
        return null;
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

      for (const item of data.matchedDeveloperMetadata ?? []) {
        const meta = item.developerMetadata;
        const dim = meta?.location?.dimensionRange;
        if (!dim) continue;
        // Proto3 JSON omits integer fields equal to 0 (e.g. default first tab gid=0, row 0).
        const resolvedSheetId = dim.sheetId ?? 0;
        const resolvedStartIndex = dim.startIndex ?? 0;
        if (resolvedSheetId === config.sheetGid) {
          return { rowIndex: resolvedStartIndex, metadataId: meta?.metadataId };
        }
      }
      return null;
    },

    async getNextEmptyRowAndGridSize(config) {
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
      const offsets = sorted.map((c) => c.idx - min.idx);

      const range = encodeURIComponent(
        `${quoteSheetTabName(config.tabName)}!${min.letter}:${max.letter}`,
      );
      const id = encodeURIComponent(config.spreadsheetId);

      const [meta, vals] = await Promise.all([
        authedJson<{
          sheets?: Array<{
            properties?: {
              sheetId?: number;
              gridProperties?: { rowCount?: number };
            };
          }>;
        }>(
          `${base}/${id}?fields=sheets(properties(sheetId,gridProperties.rowCount))`,
          { method: "GET" },
        ),
        authedJson<{ values?: unknown[][] }>(`${base}/${id}/values/${range}`, {
          method: "GET",
        }),
      ]);

      const sheetMeta = meta.sheets?.find(
        (s) => (s.properties?.sheetId ?? 0) === config.sheetGid,
      );
      if (!sheetMeta) {
        throw new Error(`Sheet gid=${config.sheetGid} not found in spreadsheet`);
      }

      const gridRowCount = sheetMeta.properties?.gridProperties?.rowCount ?? 1000;
      const nextRowIndex = findNextEmptyRowIndex(
        vals.values ?? [],
        config.headerRowCount,
        offsets,
      );
      return { nextRowIndex, gridRowCount };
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

    async deleteRow(config, rowIndex, metadataId) {
      const requests =
        config.deleteMode === "delete_row"
          ? buildDeleteRowBatchRequest(config, rowIndex)
          : buildClearMappedCellsBatchRequest(config, rowIndex, metadataId);
      await authedJson(
        `${base}/${encodeURIComponent(config.spreadsheetId)}:batchUpdate`,
        { method: "POST", body: JSON.stringify({ requests }) },
      );
    },
  };
}
