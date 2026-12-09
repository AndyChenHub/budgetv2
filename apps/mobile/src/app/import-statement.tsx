import { Ionicons } from "../components/Icon";
import {
  MAX_BANK_STATEMENT_IMPORT_ITEMS,
  classifyStatementDuplicates,
  defaultDateOrderForCurrency,
  formatCents,
  normalizeMerchant,
  parseBankStatementText,
  type ParsedStatementRow,
  type StatementDateOrderOption,
  type StatementDuplicateMatch,
  type StatementFormat,
} from "@budget-app/shared";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { useNavigation, usePreventRemove, useRouter } from "expo-router";
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  type ListRenderItemInfo,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { SlidingSegmentedControl } from "../components/Motion";
import { useBudget } from "../context/BudgetContext";
import { confirmAction } from "../lib/confirm";
import { getLocalTodayIso } from "../lib/id";
import {
  MAX_STATEMENT_FILE_BYTES,
  processPickedStatementAsset,
  type EphemeralStatementPayload,
  type PickedStatementAsset,
  type StatementFileIo,
} from "../lib/statementImport";
import {
  formatMerchantDisplayName,
  formatRecentTransactionTimestamp,
} from "../lib/transactions";
import {
  COLORS,
  LAYOUT,
  RADIUS,
  SPACING,
  buildUniqueMemberLabels,
} from "../theme";

type Stage = "pick" | "review" | "done";
type FilterTab = "all" | "new" | "possible" | "duplicates";
type BusyStage = "reading" | "parsing_pdf" | "cleaning";

interface ReviewItem {
  row: ParsedStatementRow;
  match: StatementDuplicateMatch;
  selected: boolean;
  isFlipped: boolean;
  isFirst: boolean;
  isLast: boolean;
}

const BUSY_LABELS: Record<BusyStage, string> = {
  reading: "Reading statement…",
  parsing_pdf: "Extracting lines from PDF…",
  cleaning: "Removing temporary copy…",
};

const FORMAT_LABELS: Record<StatementFormat, string> = {
  csv: "CSV",
  tsv: "TSV",
  ofx: "OFX",
  qif: "QIF",
  text: "Statement",
};

const DATE_ORDER_OPTIONS = [
  { key: "auto", label: "Auto" },
  { key: "dmy", label: "DD/MM" },
  { key: "mdy", label: "MM/DD" },
];

const EMPTY_DUPLICATE_MATCH: StatementDuplicateMatch = {
  kind: "none",
  matchedTransactionId: null,
  matchedDescription: null,
  matchedDate: null,
  matchedStatus: null,
  matchedCategory: null,
  matchedMemberId: null,
  matchedIsSharedPartner: false,
  reason: null,
};

type ParsedStatementResult = ReturnType<typeof parseBankStatementText>;

interface CachedInitialParse {
  rawText: string;
  fileName: string | null;
  formatHint: StatementFormat | undefined;
  dateOrder: StatementDateOrderOption;
  defaultDateOrder: "dmy" | "mdy";
  invertSigns: boolean;
  referenceDateIso: string;
  result: ParsedStatementResult;
}

async function createPlatformFileIo(): Promise<StatementFileIo> {
  if (Platform.OS === "web") {
    return {
      async getFileSize(asset) {
        if (asset.webFile) return asset.webFile.size;
        return asset.size ?? null;
      },
      async readHeaderBytes(asset, length) {
        if (asset.webFile) {
          const buf = await asset.webFile.slice(0, length).arrayBuffer();
          return new Uint8Array(buf);
        }
        return new Uint8Array(0);
      },
      async readUtf8Text(asset) {
        if (asset.webFile) {
          return asset.webFile.text();
        }
        const res = await fetch(asset.uri);
        return res.text();
      },
      async deleteTempFile(uri) {
        if (uri.startsWith("blob:") && typeof URL?.revokeObjectURL === "function") {
          try {
            URL.revokeObjectURL(uri);
          } catch {
            // Ignore revoke failure on already-released object URL.
          }
        }
        return true;
      },
    };
  }

  let expoFs: typeof import("expo-file-system");
  try {
    expoFs = await import("expo-file-system");
  } catch {
    throw new Error(
      "File picking requires the latest app version. Update from Settings → App updates, or paste statement text below.",
    );
  }
  const { File: ExpoFile, FileMode } = expoFs;

  return {
    async getFileSize(asset) {
      try {
        const info = new ExpoFile(asset.uri).info();
        return typeof info.size === "number" ? info.size : (asset.size ?? null);
      } catch {
        return asset.size ?? null;
      }
    },
    async readHeaderBytes(asset, length) {
      try {
        const file = new ExpoFile(asset.uri);
        const handle = file.open(FileMode.ReadOnly);
        try {
          return handle.readBytes(length);
        } finally {
          handle.close();
        }
      } catch {
        throw new Error("Couldn't read that file. Try picking it again.");
      }
    },
    async readUtf8Text(asset) {
      return new ExpoFile(asset.uri).text();
    },
    async deleteTempFile(uri) {
      try {
        const file = new ExpoFile(uri);
        if (file.exists) {
          file.delete();
        }
        return true;
      } catch {
        return false;
      }
    },
  };
}

function formatSignedAmount(amountCents: number, currencyCode: string): string {
  const formatted = formatCents(Math.abs(amountCents), currencyCode);
  return amountCents < 0 ? `+${formatted}` : formatted;
}

function formatMatchCaption(
  match: StatementDuplicateMatch,
  todayIso: string,
  memberLabels: ReadonlyMap<string, string>,
): string {
  const parts: string[] = [];
  if (match.reason) parts.push(match.reason);
  if (match.matchedDescription) {
    parts.push(formatMerchantDisplayName(match.matchedDescription));
  }
  if (match.matchedDate) {
    parts.push(
      formatRecentTransactionTimestamp(
        {
          txDate: match.matchedDate,
          occurredAt: match.matchedDate,
          source: "manual",
        },
        todayIso,
      ),
    );
  }
  if (match.matchedIsSharedPartner && match.matchedMemberId) {
    const name = memberLabels.get(match.matchedMemberId);
    if (name) parts.push(name);
  } else if (match.matchedStatus === "inbox") {
    parts.push("To Sort");
  } else if (match.matchedCategory) {
    parts.push(match.matchedCategory);
  }
  return parts.join(" · ");
}

interface ReviewRowProps {
  row: ParsedStatementRow;
  match: StatementDuplicateMatch;
  selected: boolean;
  isFlipped: boolean;
  isFirst: boolean;
  isLast: boolean;
  disabled: boolean;
  todayIso: string;
  currencyCode: string;
  memberLabels: ReadonlyMap<string, string>;
  onToggle: (rowId: string, currentlySelected: boolean) => void;
  onFlipSign: (rowId: string) => void;
}

const ReviewRow = memo(function ReviewRow({
  row,
  match,
  selected,
  isFlipped,
  isFirst,
  isLast,
  disabled,
  todayIso,
  currencyCode,
  memberLabels,
  onToggle,
  onFlipSign,
}: ReviewRowProps) {
  const isExact = match.kind === "exact";
  const isPossible = match.kind === "possible";
  const isCredit = row.amountCents < 0;
  const rowDisabled = isExact || disabled;
  const displayName = formatMerchantDisplayName(row.description);
  const dateLabel = formatRecentTransactionTimestamp(
    { txDate: row.txDate, occurredAt: row.txDate, source: "bank_statement" },
    todayIso,
  );
  const amtText = formatSignedAmount(row.amountCents, currencyCode);

  return (
    <View
      style={[
        styles.txRowWrap,
        isFirst && styles.txRowFirst,
        isLast && styles.txRowLast,
        isExact && styles.txRowMuted,
      ]}
    >
      {!isFirst ? <View style={styles.txDivider} /> : null}
      <View style={styles.txRowInner}>
        <Pressable
          disabled={rowDisabled}
          onPress={() => onToggle(row.id, selected)}
          style={({ pressed }) => [
            styles.txSelectArea,
            pressed && !rowDisabled && styles.rowPressed,
          ]}
          accessibilityRole="checkbox"
          accessibilityState={{
            checked: selected,
            disabled: rowDisabled,
          }}
          accessibilityLabel={`${displayName}, ${dateLabel}, ${amtText}${isExact ? ", already saved duplicate" : isPossible ? ", possible match" : ""}${isFlipped ? ", type switched" : ""}`}
          accessibilityHint={
            isExact
              ? undefined
              : selected
                ? "Removes this transaction from the import"
                : "Includes this transaction in the import"
          }
        >
          <View
            style={[
              styles.checkbox,
              isExact
                ? styles.checkboxLocked
                : selected
                  ? styles.checkboxChecked
                  : styles.checkboxUnchecked,
            ]}
          >
            {isExact ? (
              <Ionicons
                name="lock-closed-outline"
                size={13}
                color={COLORS.inkMuted}
              />
            ) : selected ? (
              <Ionicons name="checkmark" size={14} color={COLORS.white} />
            ) : null}
          </View>

          <View style={styles.txMid}>
            <Text
              style={[styles.txTitle, isExact && styles.txTitleMuted]}
              numberOfLines={2}
            >
              {displayName}
            </Text>
            <Text style={styles.txDate} numberOfLines={1}>
              {dateLabel}
            </Text>
            {isExact ? (
              <View style={styles.badgeNeutral}>
                <Text style={styles.badgeNeutralText} numberOfLines={2}>
                  {formatMatchCaption(match, todayIso, memberLabels)}
                </Text>
              </View>
            ) : isPossible ? (
              <View style={styles.badgeWarn}>
                <Ionicons
                  name="alert-circle-outline"
                  size={12}
                  color={COLORS.warning}
                  style={styles.badgeIcon}
                />
                <Text style={styles.badgeWarnText} numberOfLines={2}>
                  {formatMatchCaption(match, todayIso, memberLabels)}
                </Text>
              </View>
            ) : null}
          </View>
        </Pressable>

        <Pressable
          disabled={rowDisabled}
          onPress={() => onFlipSign(row.id)}
          hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
          style={({ pressed }) => [
            styles.txAmtBtn,
            pressed && !rowDisabled && styles.rowPressed,
          ]}
          accessibilityRole="button"
          accessibilityState={{ disabled: rowDisabled }}
          accessibilityLabel={
            isExact
              ? `${isCredit ? "Credit" : "Expense"} ${amtText}, locked duplicate`
              : `${isCredit ? "Credit" : "Expense"} ${amtText}`
          }
          accessibilityHint={
            isExact
              ? undefined
              : "Switches this row between expense and credit"
          }
        >
          <Text
            style={[
              styles.txAmt,
              isCredit && styles.txAmtCredit,
              isExact && styles.txTitleMuted,
            ]}
            numberOfLines={1}
          >
            {amtText}
          </Text>
          {!isExact ? (
            <View
              style={[styles.txKindPill, isCredit && styles.txKindPillCredit]}
            >
              <Ionicons
                name="swap-vertical-outline"
                size={11}
                color={isCredit ? COLORS.success : COLORS.inkSecondary}
              />
              <Text
                style={[
                  styles.txKindPillText,
                  isCredit && styles.txKindPillTextCredit,
                ]}
              >
                {isCredit ? "Credit" : "Expense"}
              </Text>
            </View>
          ) : null}
        </Pressable>
      </View>
    </View>
  );
});

export default function ImportStatementScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const {
    mode,
    household,
    members,
    activeMember,
    transactions,
    extractPdfStatement,
    importBankStatement,
    reopenTriageDeck,
  } = useBudget();

  const [stage, setStage] = useState<Stage>("pick");
  const [busyStage, setBusyStage] = useState<BusyStage | null>(null);
  const [importing, setImporting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteInput, setPasteInput] = useState("");

  // Ephemeral source payload — kept strictly in component RAM, cleared on leave/finish.
  const [sourceText, setSourceText] = useState<string>("");
  const [sourceFormatHint, setSourceFormatHint] = useState<StatementFormat | undefined>(undefined);
  const [sourceFileHintName, setSourceFileHintName] = useState<string | null>(null);
  const [sourceFromFile, setSourceFromFile] = useState(false);
  const [sourceTempRemoved, setSourceTempRemoved] = useState(false);
  const [sourcePageCount, setSourcePageCount] = useState<number | null>(null);
  const [sourceTruncatedPages, setSourceTruncatedPages] = useState(false);

  const [dateOrderOption, setDateOrderOption] =
    useState<StatementDateOrderOption>("auto");
  const [invertSigns, setInvertSigns] = useState(false);
  const [accountLabel, setAccountLabel] = useState("");
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [filterTab, setFilterTab] = useState<FilterTab>("all");
  const [manualSelection, setManualSelection] = useState<Record<string, boolean>>({});
  const [flippedRowIds, setFlippedRowIds] = useState<Record<string, boolean>>({});

  const [importSummary, setImportSummary] = useState<{
    insertedCount: number;
    duplicateCount: number;
    wasFromFile: boolean;
    tempFileRemoved: boolean;
  } | null>(null);

  const busyRef = useRef(false);
  const importingRef = useRef(false);
  const mountedRef = useRef(true);
  const confirmingLeaveRef = useRef(false);
  const initialParseRef = useRef<CachedInitialParse | null>(null);
  const prevMemberIdRef = useRef<string | null>(activeMember?.id ?? null);

  const wipeEphemeralSource = useCallback(() => {
    initialParseRef.current = null;
    setSourceText("");
    setSourceFormatHint(undefined);
    setSourceFileHintName(null);
    setSourceFromFile(false);
    setSourceTempRemoved(false);
    setSourcePageCount(null);
    setSourceTruncatedPages(false);
    setPasteInput("");
    setDateOrderOption("auto");
    setInvertSigns(false);
    setAccountLabel("");
    setOptionsOpen(false);
    setFilterTab("all");
    setManualSelection({});
    setFlippedRowIds({});
  }, []);

  useEffect(() => {
    const nextId = activeMember?.id ?? null;
    if (prevMemberIdRef.current !== null && prevMemberIdRef.current !== nextId) {
      wipeEphemeralSource();
      setImportSummary(null);
      setErrorMsg(null);
      setStage("pick");
    }
    prevMemberIdRef.current = nextId;
  }, [activeMember?.id, wipeEphemeralSource]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const todayIso = getLocalTodayIso();
  const defaultOrder = useMemo(
    () => defaultDateOrderForCurrency(household.currencyCode),
    [household.currencyCode],
  );
  const memberLabels = useMemo(
    () => buildUniqueMemberLabels(members),
    [members],
  );

  const parsed = useMemo(() => {
    if (!sourceText) return null;
    const cached = initialParseRef.current;
    if (
      cached &&
      cached.rawText === sourceText &&
      cached.fileName === sourceFileHintName &&
      cached.formatHint === sourceFormatHint &&
      cached.dateOrder === dateOrderOption &&
      cached.defaultDateOrder === defaultOrder &&
      cached.invertSigns === invertSigns &&
      cached.referenceDateIso === todayIso
    ) {
      return cached.result;
    }
    initialParseRef.current = null;
    return parseBankStatementText(sourceText, {
      fileName: sourceFileHintName,
      formatHint: sourceFormatHint,
      dateOrder: dateOrderOption,
      defaultDateOrder: defaultOrder,
      invertSigns,
      referenceDateIso: todayIso,
    });
  }, [
    sourceText,
    sourceFileHintName,
    sourceFormatHint,
    dateOrderOption,
    defaultOrder,
    invertSigns,
    todayIso,
  ]);

  // Apply per-row expense/credit toggles and rebuild sequential occurrence indexes
  // before deduplicating and hashing.
  const effectiveRows = useMemo<ParsedStatementRow[]>(() => {
    if (!parsed) return [];
    const anyFlipped = Object.values(flippedRowIds).some(Boolean);
    if (!anyFlipped) return parsed.rows;
    const occCounts = new Map<string, number>();
    return parsed.rows.map((row) => {
      const amountCents = flippedRowIds[row.id] ? -row.amountCents : row.amountCents;
      const key = `${row.txDate}|${amountCents}|${normalizeMerchant(row.description)}`;
      const occurrenceIndex = (occCounts.get(key) ?? 0) + 1;
      occCounts.set(key, occurrenceIndex);
      return { ...row, amountCents, occurrenceIndex };
    });
  }, [parsed, flippedRowIds]);

  const duplicateMap = useMemo(() => {
    if (!activeMember || effectiveRows.length === 0) return {};
    return classifyStatementDuplicates(
      effectiveRows,
      transactions,
      activeMember.id,
    );
  }, [activeMember, effectiveRows, transactions]);

  const {
    newRows,
    possibleRows,
    duplicateRows,
    selectedRows,
    selectedNetExpenseCents,
  } = useMemo(() => {
    const fresh: ParsedStatementRow[] = [];
    const possible: ParsedStatementRow[] = [];
    const dupes: ParsedStatementRow[] = [];
    const selected: ParsedStatementRow[] = [];
    let netCents = 0;

    for (const row of effectiveRows) {
      const match = duplicateMap[row.id];
      const kind = match?.kind ?? "none";
      if (kind === "exact") {
        dupes.push(row);
        continue;
      }
      if (kind === "possible") {
        possible.push(row);
        if (manualSelection[row.id] === true) {
          selected.push(row);
          netCents += row.amountCents;
        }
        continue;
      }
      fresh.push(row);
      if (manualSelection[row.id] !== false) {
        selected.push(row);
        netCents += row.amountCents;
      }
    }

    return {
      newRows: fresh,
      possibleRows: possible,
      duplicateRows: dupes,
      selectedRows: selected,
      selectedNetExpenseCents: netCents,
    };
  }, [effectiveRows, duplicateMap, manualSelection]);

  const visibleListData = useMemo<ReviewItem[]>(() => {
    const source =
      filterTab === "new"
        ? newRows
        : filterTab === "possible"
          ? possibleRows
          : filterTab === "duplicates"
            ? duplicateRows
            : effectiveRows;
    return source.map((row, idx) => {
      const match = duplicateMap[row.id] ?? EMPTY_DUPLICATE_MATCH;
      const selected =
        match.kind === "exact"
          ? false
          : match.kind === "possible"
            ? manualSelection[row.id] === true
            : manualSelection[row.id] !== false;
      return {
        row,
        match,
        selected,
        isFlipped: Boolean(flippedRowIds[row.id]),
        isFirst: idx === 0,
        isLast: idx === source.length - 1,
      };
    });
  }, [
    filterTab,
    newRows,
    possibleRows,
    duplicateRows,
    effectiveRows,
    duplicateMap,
    manualSelection,
    flippedRowIds,
  ]);

  useEffect(() => {
    if (filterTab === "new" && newRows.length === 0) {
      setFilterTab("all");
    } else if (filterTab === "possible" && possibleRows.length === 0) {
      setFilterTab("all");
    } else if (filterTab === "duplicates" && duplicateRows.length === 0) {
      setFilterTab("all");
    }
  }, [filterTab, newRows.length, possibleRows.length, duplicateRows.length]);

  const hasManualEdits = useMemo(
    () =>
      Object.keys(manualSelection).length > 0 ||
      Object.keys(flippedRowIds).length > 0,
    [manualSelection, flippedRowIds],
  );

  const loadExtractedText = useCallback(
    (
      payload: EphemeralStatementPayload,
      extHintName: string | null,
      fromFile: boolean,
    ) => {
      // Keep only the extension as a format hint (never keep the full bank filename).
      const extMatch = /\.([a-z0-9]{1,8})$/i.exec(extHintName ?? "");
      const safeExtHint = extMatch ? `statement.${extMatch[1]!.toLowerCase()}` : null;
      const referenceDateIso = getLocalTodayIso();

      const initialParse = parseBankStatementText(payload.rawText, {
        fileName: safeExtHint,
        formatHint: payload.formatHint,
        dateOrder: "auto",
        defaultDateOrder: defaultOrder,
        invertSigns: false,
        referenceDateIso,
      });

      if (initialParse.rows.length === 0) {
        initialParseRef.current = null;
        setErrorMsg(
          payload.wasPdf
            ? "No transactions could be recognised in this PDF's layout. Try exporting a CSV, OFX, or QIF statement from your bank instead."
            : "No transactions were found. Make sure each row includes a date, description, and amount.",
        );
        return;
      }

      if (initialParse.rows.length > MAX_BANK_STATEMENT_IMPORT_ITEMS) {
        initialParseRef.current = null;
        setErrorMsg(
          `Found ${initialParse.rows.length.toLocaleString()} rows, which exceeds the ${MAX_BANK_STATEMENT_IMPORT_ITEMS.toLocaleString()}-row limit per import. Export a shorter date range and try again.`,
        );
        return;
      }

      initialParseRef.current = {
        rawText: payload.rawText,
        fileName: safeExtHint,
        formatHint: payload.formatHint,
        dateOrder: "auto",
        defaultDateOrder: defaultOrder,
        invertSigns: false,
        referenceDateIso,
        result: initialParse,
      };

      setErrorMsg(null);
      setSourceText(payload.rawText);
      setSourceFormatHint(payload.formatHint);
      setSourceFileHintName(safeExtHint);
      setSourceFromFile(fromFile);
      setSourceTempRemoved(payload.tempFileRemoved);
      setSourcePageCount(payload.pageCount);
      setSourceTruncatedPages(payload.truncatedPages);
      setDateOrderOption("auto");
      setInvertSigns(false);
      setAccountLabel(initialParse.detectedAccountLabel ?? "");
      setOptionsOpen(false);
      setFilterTab("all");
      setManualSelection({});
      setFlippedRowIds({});
      setPasteInput("");
      setStage("review");
      void Haptics.notificationAsync(
        Haptics.NotificationFeedbackType.Success,
      ).catch(() => undefined);
    },
    [defaultOrder],
  );

  const handlePickFile = useCallback(async () => {
    if (busyRef.current || importingRef.current) return;
    busyRef.current = true;
    setErrorMsg(null);

    try {
      let picker: typeof import("expo-document-picker");
      try {
        picker = await import("expo-document-picker");
      } catch {
        throw new Error(
          "File picking requires the latest app version. Update from Settings → App updates, or paste statement text below.",
        );
      }

      const result = await picker.getDocumentAsync({
        type: "*/*",
        copyToCacheDirectory: true,
        multiple: false,
        base64: false,
      });

      if (result.canceled || !result.assets || result.assets.length === 0) {
        return;
      }

      const rawAsset = result.assets[0]!;
      const asset: PickedStatementAsset = {
        uri: rawAsset.uri,
        name: rawAsset.name ?? "statement",
        size: rawAsset.size ?? null,
        mimeType: rawAsset.mimeType ?? null,
        webFile: rawAsset.file ?? null,
      };

      const io = await createPlatformFileIo();
      const payload = await processPickedStatementAsset(
        asset,
        io,
        extractPdfStatement,
        (nextStage) => {
          if (mountedRef.current) setBusyStage(nextStage);
        },
      );

      if (!mountedRef.current) return;
      loadExtractedText(payload, asset.name, true);
    } catch (err) {
      if (!mountedRef.current) return;
      const msg =
        err instanceof Error && err.message.trim().length > 0
          ? err.message.trim()
          : "Could not read that bank statement. Try a CSV, OFX, QIF, or digital PDF export.";
      setErrorMsg(msg);
    } finally {
      busyRef.current = false;
      if (mountedRef.current) {
        setBusyStage(null);
      }
    }
  }, [extractPdfStatement, loadExtractedText]);

  const handlePasteFromClipboard = useCallback(async () => {
    try {
      const clip = await Clipboard.getStringAsync();
      if (!mountedRef.current) return;
      if (!clip.trim()) {
        setErrorMsg("Your clipboard is empty.");
        return;
      }
      if (clip.length > MAX_STATEMENT_FILE_BYTES) {
        setErrorMsg("Pasted text exceeds the 10 MB limit.");
        return;
      }
      setErrorMsg(null);
      setPasteInput(clip);
    } catch {
      if (mountedRef.current) {
        setErrorMsg("Could not read from the clipboard.");
      }
    }
  }, []);

  const handleProcessPaste = useCallback(() => {
    if (busyRef.current || importingRef.current) return;
    const trimmed = pasteInput.trim();
    if (!trimmed) {
      setErrorMsg("Paste statement rows first, or choose a file above.");
      return;
    }
    if (trimmed.length > MAX_STATEMENT_FILE_BYTES) {
      setErrorMsg("Pasted text exceeds the 10 MB limit.");
      return;
    }
    loadExtractedText(
      {
        rawText: pasteInput,
        pageCount: null,
        truncatedPages: false,
        tempFileRemoved: false,
        wasPdf: false,
      },
      null,
      false,
    );
  }, [pasteInput, loadExtractedText]);

  const handleToggleRow = useCallback((rowId: string, currentlySelected: boolean) => {
    setManualSelection((prev) => ({ ...prev, [rowId]: !currentlySelected }));
    void Haptics.selectionAsync().catch(() => undefined);
  }, []);

  const handleFlipRowSign = useCallback((rowId: string) => {
    setFlippedRowIds((prev) => {
      if (prev[rowId]) {
        const next = { ...prev };
        delete next[rowId];
        return next;
      }
      return { ...prev, [rowId]: true };
    });
    void Haptics.selectionAsync().catch(() => undefined);
  }, []);

  const handleSelectAllNew = useCallback(() => {
    setManualSelection((prev) => {
      const next = { ...prev };
      for (const r of newRows) {
        next[r.id] = true;
      }
      return next;
    });
  }, [newRows]);

  const handleClearSelection = useCallback(() => {
    const next: Record<string, boolean> = {};
    for (const r of effectiveRows) {
      next[r.id] = false;
    }
    setManualSelection(next);
  }, [effectiveRows]);

  const confirmDiscardReview = useCallback(
    () =>
      confirmAction({
        title: "Discard parsed transactions?",
        message: "Your statement data will be cleared from memory.",
        confirmLabel: "Discard",
        cancelLabel: "Keep reviewing",
        destructive: true,
      }),
    [],
  );

  const shouldPreventRemove = importing || stage === "review";

  useEffect(() => {
    navigation.setOptions({
      gestureEnabled: !shouldPreventRemove,
    });
  }, [navigation, shouldPreventRemove]);

  const disableRemovePrevention = usePreventRemove(
    shouldPreventRemove,
    ({ repeat }) => {
      if (
        importingRef.current ||
        stage !== "review" ||
        confirmingLeaveRef.current
      ) {
        return;
      }
      confirmingLeaveRef.current = true;
      void confirmDiscardReview()
        .then((accepted) => {
          if (!accepted || !mountedRef.current || importingRef.current) return;
          wipeEphemeralSource();
          setErrorMsg(null);
          setStage("pick");
          repeat();
        })
        .finally(() => {
          confirmingLeaveRef.current = false;
        });
    },
  );

  const handleBack = useCallback(() => {
    if (importingRef.current) return;
    if (stage === "review") {
      if (confirmingLeaveRef.current) return;
      confirmingLeaveRef.current = true;
      void confirmDiscardReview()
        .then((accepted) => {
          if (!accepted || !mountedRef.current || importingRef.current) return;
          wipeEphemeralSource();
          setErrorMsg(null);
          setStage("pick");
          disableRemovePrevention();
          router.back();
        })
        .finally(() => {
          confirmingLeaveRef.current = false;
        });
      return;
    }
    wipeEphemeralSource();
    router.back();
  }, [
    router,
    stage,
    confirmDiscardReview,
    disableRemovePrevention,
    wipeEphemeralSource,
  ]);

  const handleResetToPick = useCallback(() => {
    if (importingRef.current) return;
    const applyReset = () => {
      wipeEphemeralSource();
      setErrorMsg(null);
      setImportSummary(null);
      setStage("pick");
    };
    if (stage === "review" && hasManualEdits) {
      void confirmAction({
        title: "Replace this statement?",
        message:
          "Choosing another file clears your current selections and row type changes.",
        confirmLabel: "Replace",
        cancelLabel: "Keep reviewing",
        destructive: true,
      }).then((accepted) => {
        if (accepted && mountedRef.current && !importingRef.current) {
          applyReset();
        }
      });
      return;
    }
    applyReset();
  }, [stage, hasManualEdits, wipeEphemeralSource]);

  const handleChangeDateOrder = useCallback(
    (next: StatementDateOrderOption, currentDisplayOrder?: "dmy" | "mdy") => {
      if (
        currentDisplayOrder
          ? next === currentDisplayOrder
          : next === dateOrderOption
      ) {
        return;
      }
      const apply = () => {
        setDateOrderOption(next);
        setManualSelection({});
        setFlippedRowIds({});
      };
      if (hasManualEdits) {
        void confirmAction({
          title: "Change date order?",
          message:
            "Re-parsing dates clears your manual selections and row type changes.",
          confirmLabel: "Change & reset",
          cancelLabel: "Keep edits",
          destructive: true,
        }).then((accepted) => {
          if (accepted && mountedRef.current && !importingRef.current) {
            apply();
          }
        });
        return;
      }
      apply();
    },
    [dateOrderOption, hasManualEdits],
  );

  const handleToggleInvertSigns = useCallback(
    (next: boolean) => {
      if (next === invertSigns) return;
      const apply = () => {
        setInvertSigns(next);
        setFlippedRowIds({});
        setManualSelection({});
      };
      if (hasManualEdits) {
        void confirmAction({
          title: "Flip expenses and credits?",
          message:
            "This clears your manual selections and row type changes.",
          confirmLabel: "Flip & reset",
          cancelLabel: "Keep edits",
          destructive: true,
        }).then((accepted) => {
          if (accepted && mountedRef.current && !importingRef.current) {
            apply();
          }
        });
        return;
      }
      apply();
    },
    [invertSigns, hasManualEdits],
  );

  const handleConfirmImport = useCallback(async () => {
    if (importingRef.current || selectedRows.length === 0) return;
    importingRef.current = true;
    setImporting(true);
    setErrorMsg(null);
    const clientSkippedDupes = duplicateRows.length;
    const wasFromFile = sourceFromFile;
    const tempFileRemoved = sourceTempRemoved;

    try {
      const label = accountLabel.trim().slice(0, 40) || null;
      const result = await importBankStatement(
        selectedRows,
        label,
        duplicateRows,
      );
      if (!mountedRef.current) return;
      wipeEphemeralSource();
      setImportSummary({
        insertedCount: result.insertedCount,
        duplicateCount: clientSkippedDupes + result.duplicateCount,
        wasFromFile,
        tempFileRemoved,
      });
      setStage("done");
      void Haptics.notificationAsync(
        Haptics.NotificationFeedbackType.Success,
      ).catch(() => undefined);
    } catch (err) {
      if (!mountedRef.current) return;
      const msg =
        err instanceof Error && err.message.trim().length > 0
          ? err.message.trim()
          : "Could not import transactions. Check your connection and try again.";
      setErrorMsg(msg);
    } finally {
      importingRef.current = false;
      if (mountedRef.current) {
        setImporting(false);
      }
    }
  }, [
    selectedRows,
    duplicateRows,
    sourceFromFile,
    sourceTempRemoved,
    accountLabel,
    importBankStatement,
    wipeEphemeralSource,
  ]);

  const handleCategoriseNow = useCallback(() => {
    wipeEphemeralSource();
    router.back();
    reopenTriageDeck(Platform.OS === "ios" ? 220 : 0);
  }, [router, reopenTriageDeck, wipeEphemeralSource]);

  const renderReviewItem = useCallback(
    ({ item }: ListRenderItemInfo<ReviewItem>) => (
      <ReviewRow
        row={item.row}
        match={item.match}
        selected={item.selected}
        isFlipped={item.isFlipped}
        isFirst={item.isFirst}
        isLast={item.isLast}
        disabled={importing}
        todayIso={todayIso}
        currencyCode={household.currencyCode}
        memberLabels={memberLabels}
        onToggle={handleToggleRow}
        onFlipSign={handleFlipRowSign}
      />
    ),
    [
      importing,
      todayIso,
      household.currencyCode,
      memberLabels,
      handleToggleRow,
      handleFlipRowSign,
    ],
  );

  const filterChips = useMemo<Array<{ key: FilterTab; label: string }>>(() => {
    const chips: Array<{ key: FilterTab; label: string }> = [
      { key: "all", label: `All (${effectiveRows.length})` },
    ];
    if (newRows.length > 0) {
      chips.push({ key: "new", label: `New (${newRows.length})` });
    }
    if (possibleRows.length > 0) {
      chips.push({ key: "possible", label: `Possible (${possibleRows.length})` });
    }
    if (duplicateRows.length > 0) {
      chips.push({
        key: "duplicates",
        label: `Duplicates (${duplicateRows.length})`,
      });
    }
    return chips;
  }, [effectiveRows.length, newRows.length, possibleRows.length, duplicateRows.length]);

  const warningMessages = useMemo(() => {
    if (!parsed) return [];
    const list = [...parsed.warnings];
    if (sourceTruncatedPages && sourcePageCount) {
      list.push(
        `Read the first ${sourcePageCount} pages. Export a shorter period or CSV to import older pages.`,
      );
    }
    const skippedParts: string[] = [];
    if (parsed.skippedBoilerplateCount > 0) {
      skippedParts.push(
        `${parsed.skippedBoilerplateCount} balance/total ${parsed.skippedBoilerplateCount === 1 ? "row" : "rows"}`,
      );
    }
    if (parsed.skippedStatusCount > 0) {
      skippedParts.push(
        `${parsed.skippedStatusCount} declined/void ${parsed.skippedStatusCount === 1 ? "row" : "rows"}`,
      );
    }
    if (parsed.skippedUnparsedCount > 0) {
      skippedParts.push(
        `${parsed.skippedUnparsedCount} non-transaction ${parsed.skippedUnparsedCount === 1 ? "line" : "lines"}`,
      );
    }
    if (skippedParts.length > 0) {
      list.push(`Skipped ${skippedParts.join(", ")}.`);
    }
    return list;
  }, [parsed, sourceTruncatedPages, sourcePageCount]);

  const reviewHeader = useMemo(() => {
    if (!parsed) return null;
    const formatTag = sourcePageCount
      ? `PDF · ${sourcePageCount} ${sourcePageCount === 1 ? "page" : "pages"}`
      : FORMAT_LABELS[parsed.format];
    const hasUnselectedNew = newRows.some((r) => manualSelection[r.id] === false);

    return (
      <View style={styles.reviewHeaderWrap}>
        {sourceFromFile && sourceTempRemoved ? (
          <View style={styles.ephemeralStrip}>
            <Ionicons
              name="shield-checkmark-outline"
              size={15}
              color={COLORS.success}
              style={styles.ephemeralIcon}
            />
            <Text style={styles.ephemeralText}>
              Temporary app copy removed · parsed rows live in memory only ·{" "}
              {formatTag}
            </Text>
          </View>
        ) : sourceFromFile ? (
          <View style={styles.ephemeralStripWarn} accessibilityRole="text">
            <Ionicons
              name="alert-circle-outline"
              size={16}
              color={COLORS.warning}
              style={styles.ephemeralIcon}
            />
            <Text style={styles.ephemeralTextWarn}>
              Couldn&apos;t confirm temporary copy removal — iOS will purge app
              cache automatically · {formatTag}
            </Text>
          </View>
        ) : (
          <View style={styles.ephemeralStrip}>
            <Ionicons
              name="shield-checkmark-outline"
              size={15}
              color={COLORS.success}
              style={styles.ephemeralIcon}
            />
            <Text style={styles.ephemeralText}>
              Processed in memory only · never saved to disk · {formatTag}
            </Text>
          </View>
        )}

        <View style={styles.summaryCard}>
          <View style={styles.summaryCell}>
            <Text style={[styles.summaryNum, styles.summaryNumPrimary]}>
              {selectedRows.length}
            </Text>
            <Text style={styles.summaryLabel}>Selected</Text>
          </View>
          <View style={styles.summarySep} />
          <View style={styles.summaryCell}>
            <Text
              style={[
                styles.summaryNum,
                possibleRows.length > 0 && styles.summaryNumWarn,
              ]}
            >
              {possibleRows.length}
            </Text>
            <Text style={styles.summaryLabel}>Possible</Text>
          </View>
          <View style={styles.summarySep} />
          <View style={styles.summaryCell}>
            <Text style={styles.summaryNum}>{duplicateRows.length}</Text>
            <Text style={styles.summaryLabel}>Skipped</Text>
          </View>
        </View>

        {parsed.dateOrderAmbiguous ? (
          <View style={styles.groupCard}>
            <View style={styles.optionBlock}>
              <Text style={styles.optionTitle}>Confirm date format</Text>
              <Text style={styles.optionHint}>
                Every date in this statement uses numbers 12 or under. Pick how
                your bank formats dates.
              </Text>
              <SlidingSegmentedControl
                options={[
                  { key: "dmy", label: "DD/MM" },
                  { key: "mdy", label: "MM/DD" },
                ]}
                selectedKey={parsed.detectedDateOrder}
                onSelect={(key) => {
                  handleChangeDateOrder(
                    key === "mdy" ? "mdy" : "dmy",
                    parsed.detectedDateOrder,
                  );
                }}
              />
            </View>
          </View>
        ) : null}

        <View style={styles.groupCard}>
          <Pressable
            onPress={() => setOptionsOpen((v) => !v)}
            style={({ pressed }) => [
              styles.disclosureRow,
              pressed && styles.rowPressed,
            ]}
            accessibilityRole="button"
            accessibilityState={{ expanded: optionsOpen }}
            accessibilityLabel="Adjust parsing and account label"
          >
            <Ionicons
              name="options-outline"
              size={17}
              color={COLORS.inkSecondary}
            />
            <Text style={styles.disclosureLabel}>
              Adjust parsing &amp; label
            </Text>
            <Ionicons
              name={optionsOpen ? "chevron-up" : "chevron-down"}
              size={16}
              color={COLORS.inkSubtle}
            />
          </Pressable>

          {optionsOpen ? (
            <View style={styles.optionsBody}>
              <View style={styles.hairline} />
              <View style={styles.optionBlock}>
                <Text style={styles.optionTitle}>Date order</Text>
                <SlidingSegmentedControl
                  options={DATE_ORDER_OPTIONS}
                  selectedKey={dateOrderOption}
                  onSelect={(key) => {
                    handleChangeDateOrder(
                      key === "dmy" || key === "mdy" ? key : "auto",
                    );
                  }}
                />
              </View>

              <View style={styles.hairline} />
              <View style={styles.switchRow}>
                <View style={styles.switchCopy}>
                  <Text style={styles.optionTitle}>
                    Flip expenses &amp; credits
                  </Text>
                  <Text style={styles.optionHint}>
                    Turn on if charges are showing as green credits.
                  </Text>
                </View>
                <Switch
                  value={invertSigns}
                  onValueChange={handleToggleInvertSigns}
                  trackColor={{ false: COLORS.separator, true: COLORS.success }}
                  thumbColor={COLORS.white}
                  accessibilityLabel="Flip expenses and credits"
                />
              </View>

              <View style={styles.hairline} />
              <View style={styles.optionBlock}>
                <Text style={styles.optionTitle}>Account label (optional)</Text>
                <TextInput
                  value={accountLabel}
                  onChangeText={setAccountLabel}
                  placeholder="e.g. Everyday, Visa"
                  placeholderTextColor={COLORS.inkMuted}
                  maxLength={40}
                  returnKeyType="done"
                  style={styles.textField}
                  accessibilityLabel="Optional account label"
                />
              </View>
            </View>
          ) : null}
        </View>

        {warningMessages.length > 0 ? (
          <View style={styles.noteBox}>
            <Ionicons
              name="information-circle-outline"
              size={16}
              color={COLORS.info}
              style={styles.noteIcon}
            />
            <Text style={styles.noteText}>{warningMessages.join(" ")}</Text>
          </View>
        ) : null}

        {filterChips.length > 1 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.filterRow}
            accessibilityRole="tablist"
          >
            {filterChips.map((chip) => {
              const active = filterTab === chip.key;
              return (
                <Pressable
                  key={chip.key}
                  onPress={() => setFilterTab(chip.key)}
                  hitSlop={{ top: 3, bottom: 3 }}
                  style={({ pressed }) => [
                    styles.filterChip,
                    active && styles.filterChipActive,
                    pressed && styles.rowPressed,
                  ]}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: active }}
                  accessibilityLabel={chip.label}
                >
                  <Text
                    style={[
                      styles.filterChipText,
                      active && styles.filterChipTextActive,
                    ]}
                  >
                    {chip.label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        ) : null}

        <View style={styles.listToolbar}>
          <Text style={styles.listHint}>
            Tap row to include · tap pill to switch type
          </Text>
          {hasUnselectedNew ? (
            <Pressable
              onPress={handleSelectAllNew}
              hitSlop={{ top: 10, bottom: 10, left: 8, right: 8 }}
              accessibilityRole="button"
              accessibilityLabel="Select all new transactions"
            >
              <Text style={styles.linkText}>Select new</Text>
            </Pressable>
          ) : selectedRows.length > 0 ? (
            <Pressable
              onPress={handleClearSelection}
              hitSlop={{ top: 10, bottom: 10, left: 8, right: 8 }}
              accessibilityRole="button"
              accessibilityLabel="Clear selection"
            >
              <Text style={styles.linkText}>Clear</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    );
  }, [
    parsed,
    sourcePageCount,
    sourceFromFile,
    sourceTempRemoved,
    selectedRows.length,
    possibleRows.length,
    duplicateRows.length,
    newRows,
    manualSelection,
    optionsOpen,
    dateOrderOption,
    invertSigns,
    accountLabel,
    warningMessages,
    filterChips,
    filterTab,
    handleChangeDateOrder,
    handleToggleInvertSigns,
    handleSelectAllNew,
    handleClearSelection,
  ]);

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <View style={styles.header}>
        <Pressable
          onPress={handleBack}
          disabled={importing}
          style={({ pressed }) => [
            styles.headerBtn,
            pressed && !importing && styles.rowPressed,
            importing && styles.disabledOpacity,
          ]}
          accessibilityRole="button"
          accessibilityState={{ disabled: importing }}
          accessibilityLabel={stage === "review" ? "Cancel import" : "Back to Settings"}
        >
          <Ionicons name="chevron-back" size={20} color={COLORS.primaryText} />
          <Text style={styles.headerBtnText}>
            {stage === "review" ? "Cancel" : "Settings"}
          </Text>
        </Pressable>

        <Text
          style={styles.headerTitle}
          accessibilityRole="header"
          numberOfLines={1}
        >
          Bank statement
        </Text>

        {stage === "review" ? (
          <Pressable
            onPress={handleResetToPick}
            disabled={importing}
            style={({ pressed }) => [
              styles.headerRightBtn,
              pressed && !importing && styles.rowPressed,
              importing && styles.disabledOpacity,
            ]}
            accessibilityRole="button"
            accessibilityState={{ disabled: importing }}
            accessibilityLabel="Choose a different file"
          >
            <Text style={styles.headerBtnText}>Replace</Text>
          </Pressable>
        ) : (
          <View style={styles.headerSpacer} />
        )}
      </View>

      {stage === "pick" ? (
        <KeyboardAvoidingView
          style={styles.flex}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          keyboardVerticalOffset={Platform.OS === "ios" ? 16 : 0}
        >
          <ScrollView
            contentContainerStyle={styles.pickContent}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.heroCard}>
              <View style={styles.heroIconWrap}>
                <Ionicons
                  name="document-text-outline"
                  size={26}
                  color={COLORS.primaryText}
                />
              </View>
              <Text style={styles.heroTitle}>Import from any bank</Text>
              <Text style={styles.heroSubtitle}>
                Choose a PDF, CSV, TSV, OFX, QFX, or QIF statement (up to 10 MB).
                You’ll review matches before sending them to To Sort.
              </Text>

              {busyStage ? (
                <View style={styles.busyBox}>
                  <ActivityIndicator color={COLORS.primary} />
                  <Text style={styles.busyText}>{BUSY_LABELS[busyStage]}</Text>
                </View>
              ) : (
                <Pressable
                  onPress={() => void handlePickFile()}
                  style={({ pressed }) => [
                    styles.primaryBtn,
                    pressed && styles.primaryBtnPressed,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel="Choose bank statement file"
                >
                  <Ionicons name="folder-open-outline" size={18} color={COLORS.white} />
                  <Text style={styles.primaryBtnText}>Choose file</Text>
                </Pressable>
              )}

              {mode === "demo" ? (
                <Text style={styles.demoHint}>
                  Demo mode reads CSV, TSV, OFX, QFX, and QIF on this device.
                  Sign in to extract PDF statements.
                </Text>
              ) : null}
            </View>

            {errorMsg ? (
              <View style={styles.errorBox} accessibilityRole="alert">
                <Ionicons
                  name="alert-circle"
                  size={18}
                  color={COLORS.danger}
                  style={styles.errorIcon}
                />
                <Text style={styles.errorText}>{errorMsg}</Text>
              </View>
            ) : null}

            <View style={styles.groupCard}>
              <Pressable
                onPress={() => setPasteOpen((v) => !v)}
                disabled={busyStage !== null}
                style={({ pressed }) => [
                  styles.disclosureRow,
                  pressed && styles.rowPressed,
                ]}
                accessibilityRole="button"
                accessibilityState={{
                  expanded: pasteOpen,
                  disabled: busyStage !== null,
                }}
                accessibilityLabel="Paste statement text instead"
              >
                <Ionicons
                  name="clipboard-outline"
                  size={17}
                  color={COLORS.inkSecondary}
                />
                <Text style={styles.disclosureLabel}>
                  Paste statement text
                </Text>
                <Ionicons
                  name={pasteOpen ? "chevron-up" : "chevron-down"}
                  size={16}
                  color={COLORS.inkSubtle}
                />
              </Pressable>

              {pasteOpen ? (
                <View style={styles.pasteBody}>
                  <View style={styles.hairline} />
                  <TextInput
                    value={pasteInput}
                    onChangeText={(val) => {
                      setPasteInput(val);
                      if (errorMsg) setErrorMsg(null);
                    }}
                    placeholder="Paste CSV rows or copied lines from your bank statement…"
                    placeholderTextColor={COLORS.inkMuted}
                    multiline
                    textAlignVertical="top"
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={styles.pasteInput}
                    accessibilityLabel="Statement text input"
                  />
                  <View style={styles.pasteActions}>
                    <Pressable
                      onPress={() => void handlePasteFromClipboard()}
                      style={({ pressed }) => [
                        styles.secondaryBtn,
                        pressed && styles.rowPressed,
                      ]}
                      accessibilityRole="button"
                      accessibilityLabel="Paste from clipboard"
                    >
                      <Text style={styles.secondaryBtnText}>Paste</Text>
                    </Pressable>
                    <Pressable
                      onPress={handleProcessPaste}
                      disabled={!pasteInput.trim()}
                      style={({ pressed }) => [
                        styles.primaryBtnSmall,
                        !pasteInput.trim() && styles.disabledOpacity,
                        pressed && pasteInput.trim() && styles.primaryBtnPressed,
                      ]}
                      accessibilityRole="button"
                      accessibilityState={{ disabled: !pasteInput.trim() }}
                      accessibilityLabel="Process pasted statement text"
                    >
                      <Text style={styles.primaryBtnText}>Process text</Text>
                    </Pressable>
                  </View>
                </View>
              ) : null}
            </View>

            <View style={styles.infoGroup}>
              <View style={styles.infoRow}>
                <Ionicons
                  name="shield-checkmark-outline"
                  size={17}
                  color={COLORS.inkSecondary}
                />
                <Text style={styles.infoRowText}>
                  CSV, TSV, OFX, QFX, and QIF files stay 100% on your iPhone.
                  PDFs are sent temporarily (renamed statement.pdf) only to
                  extract text lines and are never stored on our server.
                </Text>
              </View>
              <View style={styles.infoDivider} />
              <View style={styles.infoRow}>
                <Ionicons
                  name="copy-outline"
                  size={17}
                  color={COLORS.inkSecondary}
                />
                <Text style={styles.infoRowText}>
                  Exact duplicates are skipped automatically, and close card
                  settlement matches (±3 days) are unchecked for your review.
                </Text>
              </View>
              <View style={styles.infoDivider} />
              <View style={styles.infoRow}>
                <Ionicons
                  name="calendar-outline"
                  size={17}
                  color={COLORS.inkSecondary}
                />
                <Text style={styles.infoRowText}>
                  Every entry keeps the original date from your statement and
                  waits privately in To Sort until you categorise it.
                </Text>
              </View>
            </View>

            <Text style={styles.footnote}>
              Your original file in iPhone Files or iCloud Drive stays untouched.
              Only the app’s temporary working copy is removed.
            </Text>
          </ScrollView>
        </KeyboardAvoidingView>
      ) : stage === "review" ? (
        <View style={styles.flex}>
          <FlatList
            data={visibleListData}
            keyExtractor={(item) => item.row.id}
            renderItem={renderReviewItem}
            ListHeaderComponent={reviewHeader ?? undefined}
            ListEmptyComponent={
              <View style={styles.emptyBox}>
                <Text style={styles.emptyText}>
                  No transactions in this filter.
                </Text>
                {filterTab !== "all" ? (
                  <Pressable
                    onPress={() => setFilterTab("all")}
                    style={({ pressed }) => [
                      styles.secondaryBtn,
                      pressed && styles.rowPressed,
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel="Show all transactions"
                  >
                    <Text style={styles.secondaryBtnText}>Show all</Text>
                  </Pressable>
                ) : null}
              </View>
            }
            contentContainerStyle={styles.listContent}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            initialNumToRender={20}
            maxToRenderPerBatch={24}
            windowSize={7}
          />

          <SafeAreaView edges={["bottom"]} style={styles.footerSafe}>
            <View style={styles.footerInner}>
              {errorMsg ? (
                <View style={styles.footerError} accessibilityRole="alert">
                  <Ionicons name="alert-circle" size={16} color={COLORS.danger} />
                  <Text style={styles.footerErrorText}>{errorMsg}</Text>
                </View>
              ) : null}

              {selectedRows.length > 0 ? (
                <View style={styles.footerMeta}>
                  <Text style={styles.footerMetaLabel}>
                    {selectedRows.length}{" "}
                    {selectedRows.length === 1 ? "entry" : "entries"} for To Sort
                  </Text>
                  <Text style={styles.footerMetaValue}>
                    Net {formatSignedAmount(selectedNetExpenseCents, household.currencyCode)}
                  </Text>
                </View>
              ) : null}

              <Pressable
                onPress={() => void handleConfirmImport()}
                disabled={importing || selectedRows.length === 0}
                style={({ pressed }) => [
                  styles.primaryBtn,
                  importing && styles.primaryBtnBusy,
                  !importing &&
                    selectedRows.length === 0 &&
                    styles.disabledOpacity,
                  pressed &&
                    !importing &&
                    selectedRows.length > 0 &&
                    styles.primaryBtnPressed,
                ]}
                accessibilityRole="button"
                accessibilityState={{
                  disabled: importing || selectedRows.length === 0,
                  busy: importing,
                }}
                accessibilityLabel={
                  selectedRows.length > 0
                    ? `Add ${selectedRows.length} ${selectedRows.length === 1 ? "transaction" : "transactions"} to To Sort`
                    : "No transactions selected"
                }
              >
                {importing ? (
                  <>
                    <ActivityIndicator color={COLORS.white} size="small" />
                    <Text style={styles.primaryBtnText}>Adding to To Sort…</Text>
                  </>
                ) : (
                  <Text style={styles.primaryBtnText}>
                    {selectedRows.length === 0
                      ? "No new transactions selected"
                      : `Add ${selectedRows.length} to To Sort`}
                  </Text>
                )}
              </Pressable>
            </View>
          </SafeAreaView>
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={styles.doneContent}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.doneCard}>
            <View style={styles.doneIconWrap}>
              <Ionicons
                name="checkmark-circle"
                size={40}
                color={COLORS.success}
              />
            </View>
            <Text style={styles.heroTitle}>
              {importSummary && importSummary.insertedCount > 0
                ? `${importSummary.insertedCount} ready to categorise`
                : "Everything was already saved"}
            </Text>
            <Text style={styles.heroSubtitle}>
              {importSummary && importSummary.insertedCount > 0
                ? importSummary.duplicateCount > 0
                  ? `${importSummary.duplicateCount} duplicate ${importSummary.duplicateCount === 1 ? "entry was" : "entries were"} skipped.`
                  : "All selected entries kept their bank statement date."
                : `${importSummary?.duplicateCount ?? 0} matching ${(importSummary?.duplicateCount ?? 0) === 1 ? "entry was" : "entries were"} already in your ledger.`}
              {importSummary?.wasFromFile
                ? importSummary.tempFileRemoved
                  ? " The temporary statement file and parsed text have been removed."
                  : " Parsed text and rows have been cleared from memory."
                : " The pasted text and parsed rows have been cleared from memory."}
            </Text>

            {importSummary?.wasFromFile && !importSummary.tempFileRemoved ? (
              <View style={styles.ephemeralStripWarn} accessibilityRole="text">
                <Ionicons
                  name="alert-circle-outline"
                  size={16}
                  color={COLORS.warning}
                  style={styles.ephemeralIcon}
                />
                <Text style={styles.ephemeralTextWarn}>
                  Couldn&apos;t confirm temporary copy removal — iOS will purge
                  app cache automatically.
                </Text>
              </View>
            ) : null}

            {importSummary && importSummary.insertedCount > 0 ? (
              <Pressable
                onPress={handleCategoriseNow}
                style={({ pressed }) => [
                  styles.primaryBtn,
                  pressed && styles.primaryBtnPressed,
                ]}
                accessibilityRole="button"
                accessibilityLabel="Categorise imported transactions in To Sort"
              >
                <Text style={styles.primaryBtnText}>Categorise now</Text>
              </Pressable>
            ) : null}

            <Pressable
              onPress={handleResetToPick}
              style={({ pressed }) => [
                styles.secondaryBtnFull,
                pressed && styles.rowPressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Import another bank statement"
            >
              <Text style={styles.secondaryBtnText}>Import another</Text>
            </Pressable>

            <Pressable
              onPress={handleBack}
              style={({ pressed }) => [
                styles.ghostBtn,
                pressed && styles.rowPressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Done"
            >
              <Text style={styles.ghostBtnText}>Done</Text>
            </Pressable>
          </View>
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  flex: {
    flex: 1,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: COLORS.surface,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.separator,
    paddingHorizontal: SPACING.sm,
    minHeight: 52,
  },
  headerBtn: {
    flexDirection: "row",
    alignItems: "center",
    minWidth: 76,
    minHeight: 44,
    paddingHorizontal: SPACING.xs,
    borderRadius: RADIUS.sm,
  },
  headerRightBtn: {
    alignItems: "flex-end",
    justifyContent: "center",
    minWidth: 76,
    minHeight: 44,
    paddingHorizontal: SPACING.sm,
    borderRadius: RADIUS.sm,
  },
  headerSpacer: {
    width: 76,
  },
  headerBtnText: {
    fontSize: 16,
    fontWeight: "500",
    color: COLORS.primaryText,
  },
  headerTitle: {
    flex: 1,
    textAlign: "center",
    fontSize: 17,
    fontWeight: "600",
    color: COLORS.inkPrimary,
  },
  pickContent: {
    padding: SPACING.lg,
    gap: SPACING.lg,
    maxWidth: LAYOUT.pageMaxWidth,
    width: "100%",
    alignSelf: "center",
  },
  doneContent: {
    padding: SPACING.lg,
    paddingTop: SPACING.xxxl,
    maxWidth: LAYOUT.pageMaxWidth,
    width: "100%",
    alignSelf: "center",
  },
  heroCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    padding: SPACING.xl,
    alignItems: "center",
    gap: SPACING.md,
  },
  doneCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    padding: SPACING.xl,
    alignItems: "center",
    gap: SPACING.md,
  },
  heroIconWrap: {
    width: 52,
    height: 52,
    borderRadius: RADIUS.chip,
    backgroundColor: COLORS.primarySoft,
    alignItems: "center",
    justifyContent: "center",
  },
  doneIconWrap: {
    width: 60,
    height: 60,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.successSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  heroTitle: {
    fontSize: 21,
    fontWeight: "700",
    color: COLORS.inkPrimary,
    textAlign: "center",
    letterSpacing: -0.3,
  },
  heroSubtitle: {
    fontSize: 14.5,
    lineHeight: 20,
    color: COLORS.inkMuted,
    textAlign: "center",
  },
  demoHint: {
    fontSize: 12.5,
    lineHeight: 17,
    color: COLORS.inkMuted,
    textAlign: "center",
  },
  busyBox: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: SPACING.sm,
    minHeight: 48,
    width: "100%",
    backgroundColor: COLORS.surfaceMuted,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.lg,
  },
  busyText: {
    fontSize: 15,
    fontWeight: "500",
    color: COLORS.inkSecondary,
  },
  primaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: SPACING.sm,
    width: "100%",
    minHeight: 48,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.primary,
    paddingHorizontal: SPACING.lg,
  },
  primaryBtnSmall: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    minHeight: 44,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.primary,
    paddingHorizontal: SPACING.md,
  },
  primaryBtnPressed: {
    opacity: 0.86,
  },
  primaryBtnBusy: {
    backgroundColor: COLORS.primaryBusy,
  },
  primaryBtnText: {
    fontSize: 16,
    fontWeight: "600",
    color: COLORS.white,
  },
  secondaryBtn: {
    alignItems: "center",
    justifyContent: "center",
    minHeight: 44,
    paddingHorizontal: SPACING.lg,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surfaceSubtle,
  },
  secondaryBtnFull: {
    alignItems: "center",
    justifyContent: "center",
    width: "100%",
    minHeight: 46,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surfaceSubtle,
  },
  secondaryBtnText: {
    fontSize: 15.5,
    fontWeight: "600",
    color: COLORS.inkPrimary,
  },
  ghostBtn: {
    alignItems: "center",
    justifyContent: "center",
    minHeight: 44,
    paddingHorizontal: SPACING.xl,
    borderRadius: RADIUS.md,
  },
  ghostBtnText: {
    fontSize: 15.5,
    fontWeight: "500",
    color: COLORS.primaryText,
  },
  disabledOpacity: {
    opacity: 0.45,
  },
  rowPressed: {
    backgroundColor: COLORS.surfaceMuted,
  },
  errorBox: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: SPACING.sm,
    backgroundColor: COLORS.dangerSoft,
    borderWidth: 1,
    borderColor: COLORS.dangerBorder,
    borderRadius: RADIUS.md,
    padding: SPACING.md,
  },
  errorIcon: {
    marginTop: 1,
  },
  errorText: {
    flex: 1,
    fontSize: 13.5,
    lineHeight: 19,
    color: COLORS.danger,
  },
  groupCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    overflow: "hidden",
  },
  disclosureRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.md,
    minHeight: 48,
    paddingHorizontal: SPACING.lg,
  },
  disclosureLabel: {
    flex: 1,
    fontSize: 15.5,
    fontWeight: "500",
    color: COLORS.inkPrimary,
  },
  hairline: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: COLORS.divider,
    marginLeft: SPACING.lg,
  },
  pasteBody: {
    paddingBottom: SPACING.lg,
  },
  pasteInput: {
    margin: SPACING.lg,
    marginBottom: SPACING.md,
    minHeight: 128,
    maxHeight: 220,
    backgroundColor: COLORS.surfaceMuted,
    borderRadius: RADIUS.md,
    padding: SPACING.md,
    fontSize: 16,
    lineHeight: 21,
    color: COLORS.inkPrimary,
  },
  pasteActions: {
    flexDirection: "row",
    gap: SPACING.sm,
    paddingHorizontal: SPACING.lg,
  },
  infoGroup: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    paddingVertical: SPACING.xs,
  },
  infoRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: SPACING.md,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
  },
  infoRowText: {
    flex: 1,
    fontSize: 13.5,
    lineHeight: 19,
    color: COLORS.inkSecondary,
  },
  infoDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: COLORS.divider,
    marginLeft: 48,
  },
  footnote: {
    fontSize: 12.5,
    lineHeight: 17,
    color: COLORS.inkMuted,
    paddingHorizontal: SPACING.xs,
  },
  listContent: {
    padding: SPACING.lg,
    paddingBottom: SPACING.xxxl,
    maxWidth: LAYOUT.pageMaxWidth,
    width: "100%",
    alignSelf: "center",
  },
  reviewHeaderWrap: {
    gap: SPACING.md,
    marginBottom: SPACING.sm,
  },
  ephemeralStrip: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "center",
    gap: SPACING.xs,
    paddingHorizontal: SPACING.sm,
  },
  ephemeralStripWarn: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: SPACING.sm,
    width: "100%",
    backgroundColor: COLORS.warningSoft,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
  },
  ephemeralIcon: {
    marginTop: 1,
    flexShrink: 0,
  },
  ephemeralText: {
    flexShrink: 1,
    fontSize: 12.5,
    lineHeight: 17,
    fontWeight: "500",
    color: COLORS.success,
    textAlign: "center",
    fontVariant: ["tabular-nums"],
  },
  ephemeralTextWarn: {
    flex: 1,
    fontSize: 12.5,
    lineHeight: 17,
    fontWeight: "500",
    color: COLORS.warning,
    fontVariant: ["tabular-nums"],
  },
  summaryCard: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    paddingVertical: SPACING.md,
  },
  summaryCell: {
    flex: 1,
    alignItems: "center",
    gap: 2,
  },
  summarySep: {
    width: StyleSheet.hairlineWidth,
    height: 30,
    backgroundColor: COLORS.divider,
  },
  summaryNum: {
    fontSize: 20,
    fontWeight: "700",
    color: COLORS.inkPrimary,
    fontVariant: ["tabular-nums"],
  },
  summaryNumPrimary: {
    color: COLORS.primaryText,
  },
  summaryNumWarn: {
    color: COLORS.warning,
  },
  summaryLabel: {
    fontSize: 12,
    color: COLORS.inkMuted,
  },
  optionsBody: {
    paddingBottom: SPACING.xs,
  },
  optionBlock: {
    padding: SPACING.lg,
    gap: SPACING.sm,
  },
  optionTitle: {
    fontSize: 14.5,
    fontWeight: "600",
    color: COLORS.inkPrimary,
  },
  optionHint: {
    fontSize: 12.5,
    lineHeight: 17,
    color: COLORS.inkMuted,
  },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.md,
    padding: SPACING.lg,
  },
  switchCopy: {
    flex: 1,
    gap: 2,
  },
  textField: {
    backgroundColor: COLORS.surfaceMuted,
    borderRadius: RADIUS.sm,
    paddingHorizontal: SPACING.md,
    minHeight: 44,
    fontSize: 16,
    color: COLORS.inkPrimary,
  },
  noteBox: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: SPACING.sm,
    backgroundColor: COLORS.infoSoft,
    borderRadius: RADIUS.md,
    padding: SPACING.md,
  },
  noteIcon: {
    marginTop: 1,
  },
  noteText: {
    flex: 1,
    fontSize: 12.5,
    lineHeight: 18,
    color: COLORS.info,
  },
  filterRow: {
    gap: SPACING.sm,
    paddingVertical: 2,
  },
  filterChip: {
    minHeight: 38,
    paddingHorizontal: SPACING.chip,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: COLORS.separator,
    alignItems: "center",
    justifyContent: "center",
  },
  filterChipActive: {
    backgroundColor: COLORS.primary,
    borderColor: COLORS.primary,
  },
  filterChipText: {
    fontSize: 13.5,
    fontWeight: "500",
    color: COLORS.inkSecondary,
    fontVariant: ["tabular-nums"],
  },
  filterChipTextActive: {
    color: COLORS.white,
    fontWeight: "600",
  },
  listToolbar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
    paddingHorizontal: SPACING.xs,
    paddingTop: SPACING.xs,
  },
  listHint: {
    flex: 1,
    fontSize: 12,
    color: COLORS.inkMuted,
  },
  linkText: {
    fontSize: 13.5,
    fontWeight: "600",
    color: COLORS.primaryText,
  },
  txRowWrap: {
    backgroundColor: COLORS.surface,
    overflow: "hidden",
  },
  txRowFirst: {
    borderTopLeftRadius: RADIUS.lg,
    borderTopRightRadius: RADIUS.lg,
  },
  txRowLast: {
    borderBottomLeftRadius: RADIUS.lg,
    borderBottomRightRadius: RADIUS.lg,
  },
  txRowMuted: {
    backgroundColor: COLORS.surfaceTinted,
  },
  txDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: COLORS.divider,
    marginLeft: 52,
  },
  txRowInner: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 60,
  },
  txSelectArea: {
    flex: 1,
    flexDirection: "row",
    alignItems: "flex-start",
    gap: SPACING.md,
    paddingVertical: SPACING.md,
    paddingLeft: SPACING.lg,
    paddingRight: SPACING.sm,
    minWidth: 0,
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: RADIUS.xs,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 1,
  },
  checkboxChecked: {
    backgroundColor: COLORS.primary,
  },
  checkboxUnchecked: {
    borderWidth: 1.5,
    borderColor: COLORS.separator,
    backgroundColor: COLORS.surface,
  },
  checkboxLocked: {
    backgroundColor: COLORS.surfaceSubtle,
  },
  txMid: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  txTitle: {
    fontSize: 15,
    fontWeight: "500",
    color: COLORS.inkPrimary,
    lineHeight: 19,
  },
  txTitleMuted: {
    color: COLORS.inkMuted,
  },
  txDate: {
    fontSize: 12.5,
    color: COLORS.inkMuted,
    fontVariant: ["tabular-nums"],
  },
  badgeNeutral: {
    alignSelf: "flex-start",
    backgroundColor: COLORS.surfaceSubtle,
    borderRadius: RADIUS.xs,
    paddingHorizontal: SPACING.sm,
    paddingVertical: 3,
    marginTop: 4,
  },
  badgeNeutralText: {
    fontSize: 11.5,
    color: COLORS.inkMuted,
    lineHeight: 15,
  },
  badgeWarn: {
    flexDirection: "row",
    alignItems: "flex-start",
    alignSelf: "flex-start",
    gap: 4,
    backgroundColor: COLORS.warningSoft,
    borderRadius: RADIUS.xs,
    paddingHorizontal: SPACING.sm,
    paddingVertical: 3,
    marginTop: 4,
  },
  badgeIcon: {
    marginTop: 1,
  },
  badgeWarnText: {
    flexShrink: 1,
    fontSize: 11.5,
    color: COLORS.warning,
    lineHeight: 15,
  },
  txAmtBtn: {
    alignItems: "flex-end",
    justifyContent: "center",
    paddingVertical: SPACING.md,
    paddingRight: SPACING.lg,
    paddingLeft: SPACING.xs,
    minHeight: 44,
    borderRadius: RADIUS.sm,
  },
  txAmt: {
    fontSize: 15,
    fontWeight: "600",
    color: COLORS.inkPrimary,
    fontVariant: ["tabular-nums"],
  },
  txAmtCredit: {
    color: COLORS.success,
  },
  txKindPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    marginTop: 4,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surfaceMuted,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: COLORS.separator,
  },
  txKindPillCredit: {
    backgroundColor: COLORS.successSoft,
    borderColor: COLORS.successMark,
  },
  txKindPillText: {
    fontSize: 11,
    fontWeight: "500",
    color: COLORS.inkSecondary,
  },
  txKindPillTextCredit: {
    color: COLORS.success,
  },
  emptyBox: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    padding: SPACING.xxl,
    gap: SPACING.md,
    alignItems: "center",
  },
  emptyText: {
    fontSize: 14.5,
    color: COLORS.inkMuted,
  },
  footerSafe: {
    backgroundColor: COLORS.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.separator,
  },
  footerInner: {
    padding: SPACING.lg,
    paddingTop: SPACING.md,
    gap: SPACING.sm,
    maxWidth: LAYOUT.pageMaxWidth,
    width: "100%",
    alignSelf: "center",
  },
  footerError: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.xs,
    backgroundColor: COLORS.dangerSoft,
    borderWidth: 1,
    borderColor: COLORS.dangerBorder,
    borderRadius: RADIUS.sm,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
  },
  footerErrorText: {
    flex: 1,
    fontSize: 12.5,
    color: COLORS.danger,
  },
  footerMeta: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  footerMetaLabel: {
    fontSize: 13,
    color: COLORS.inkMuted,
    fontVariant: ["tabular-nums"],
  },
  footerMetaValue: {
    fontSize: 13.5,
    fontWeight: "600",
    color: COLORS.inkPrimary,
    fontVariant: ["tabular-nums"],
  },
});
