import { z } from "zod";
import { isValidIsoDate } from "./sheets";

const columnLetterSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z]{1,3}$/, "Must be a valid A1 column letter")
  .transform((v) => v.toUpperCase());

const isoDateSchema = z
  .string()
  .trim()
  .refine(isValidIsoDate, "Must be a valid YYYY-MM-DD calendar date");

const nonEmptyTrimmed = (label: string, max = 200) =>
  z
    .string()
    .transform((s) => s.trim())
    .pipe(z.string().min(1, `${label} is required`).max(max));

const MAX_AMOUNT_CENTS = 99_999_999_99;

const signedAmountCentsSchema = z
  .number()
  .int()
  .refine(
    (n) => n !== 0 && Math.abs(n) <= MAX_AMOUNT_CENTS,
    "amountCents must be a non-zero integer within supported bounds",
  );

export const DEFAULT_CATEGORIES = [
  "SHOPPING",
  "GROCERIES",
  "DINING OUT",
  "ENTERTAINMENT",
  "TRAVEL",
  "PERSONAL CARE",
  "AUTO",
  "UNCATEGORISED",
] as const;

export const sheetConfigSchema = z
  .object({
    spreadsheetId: nonEmptyTrimmed("spreadsheetId", 128),
    tabRoutingMode: z
      .enum(["monthly_member", "fixed"])
      .default("monthly_member"),
    sheetGid: z.number().int().nonnegative(),
    tabName: nonEmptyTrimmed("tabName", 100),
    headerRowCount: z.number().int().min(0).max(200).default(37),
    headerMarker: z.string().trim().max(40).default("DATE"),
    footerMarker: z.string().trim().max(40).default("Total"),
    autoInsertAboveTotal: z.boolean().default(true),
    columns: z.object({
      date: columnLetterSchema,
      transaction: columnLetterSchema,
      type: columnLetterSchema,
      amount: columnLetterSchema,
    }),
    dateMode: z.enum(["serial", "iso_string"]).default("serial"),
    amountSign: z.enum(["positive", "negative"]).default("positive"),
    trackingMode: z
      .enum(["developer_metadata", "hidden_column"])
      .default("developer_metadata"),
    trackingColumn: columnLetterSchema.optional(),
    deleteMode: z
      .enum(["clear_mapped_cells", "delete_row"])
      .default("clear_mapped_cells"),
    verifiedLayout: z.boolean().default(false),
  })
  .superRefine((cfg, ctx) => {
    const used = new Set<string>();
    const entries: Array<[string, string]> = [
      ["date", cfg.columns.date],
      ["transaction", cfg.columns.transaction],
      ["type", cfg.columns.type],
      ["amount", cfg.columns.amount],
    ];
    if (cfg.trackingMode === "hidden_column") {
      if (!cfg.trackingColumn) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "trackingColumn is required when trackingMode is hidden_column",
          path: ["trackingColumn"],
        });
      } else {
        entries.push(["trackingColumn", cfg.trackingColumn]);
      }
    }
    for (const [field, col] of entries) {
      if (used.has(col)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate column letter "${col}"`,
          path: ["columns", field],
        });
      }
      used.add(col);
    }
  });

export type SheetConfig = z.infer<typeof sheetConfigSchema>;

export const DEFAULT_SHEET_CONFIG: SheetConfig = {
  spreadsheetId: "1MKB4Z9grRqxhlQsW4uMg8wGWnQU_-A0idoMVQaFt1gs",
  tabRoutingMode: "monthly_member",
  sheetGid: 1364416681,
  tabName: "budget",
  headerRowCount: 37,
  headerMarker: "DATE",
  footerMarker: "Total",
  autoInsertAboveTotal: true,
  columns: {
    date: "J",
    transaction: "K",
    type: "L",
    amount: "M",
  },
  dateMode: "serial",
  amountSign: "positive",
  trackingMode: "developer_metadata",
  deleteMode: "clear_mapped_cells",
  verifiedLayout: true,
};

export const applePayIngestSchema = z.object({
  merchant: nonEmptyTrimmed("merchant", 200),
  amount: z.union([z.string().min(1).max(40), z.number().positive().finite()]),
  card_label: z
    .string()
    .max(100)
    .transform((s) => s.trim())
    .optional()
    .nullable(),
  occurred_at: z
    .string()
    .trim()
    .refine((v) => !Number.isNaN(Date.parse(v)), "Invalid occurred_at timestamp")
    .optional(),
  tx_date: isoDateSchema.optional(),
  client_event_id: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .optional()
    .nullable(),
});

export type ApplePayIngestPayload = z.infer<typeof applePayIngestSchema>;

export const approveInboxTxSchema = z.object({
  transactionId: z.string().uuid(),
  expectedVersion: z.number().int().positive(),
  txDate: isoDateSchema,
  description: nonEmptyTrimmed("description", 200),
  categoryType: nonEmptyTrimmed("categoryType", 80),
  amountCents: signedAmountCentsSchema,
  idempotencyKey: z.string().uuid(),
});

export type ApproveInboxTxInput = z.infer<typeof approveInboxTxSchema>;

export const dismissInboxTxSchema = z.object({
  transactionId: z.string().uuid(),
  expectedVersion: z.number().int().positive(),
  idempotencyKey: z.string().uuid(),
});

export type DismissInboxTxInput = z.infer<typeof dismissInboxTxSchema>;

export const createManualTxSchema = z
  .object({
    householdId: z.string().uuid(),
    memberId: z.string().uuid(),
    status: z.enum(["inbox", "logged"]).default("logged"),
    txDate: isoDateSchema,
    description: nonEmptyTrimmed("description", 200),
    categoryType: z
      .string()
      .transform((s) => s.trim())
      .pipe(z.string().max(80))
      .nullable(),
    amountCents: signedAmountCentsSchema,
    cardLabel: z.string().trim().max(100).nullable().optional(),
    clientMutationId: z.string().uuid(),
  })
  .superRefine((val, ctx) => {
    if (val.status === "logged" && (!val.categoryType || val.categoryType.length === 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "categoryType is required when creating a logged transaction",
        path: ["categoryType"],
      });
    }
  });

export type CreateManualTxInput = z.infer<typeof createManualTxSchema>;

export const editLoggedTxSchema = z.object({
  transactionId: z.string().uuid(),
  expectedVersion: z.number().int().positive(),
  txDate: isoDateSchema,
  description: nonEmptyTrimmed("description", 200),
  categoryType: nonEmptyTrimmed("categoryType", 80),
  amountCents: signedAmountCentsSchema,
  idempotencyKey: z.string().uuid(),
});

export type EditLoggedTxInput = z.infer<typeof editLoggedTxSchema>;

export const deleteTxSchema = z.object({
  transactionId: z.string().uuid(),
  expectedVersion: z.number().int().positive(),
  idempotencyKey: z.string().uuid(),
});

export type DeleteTxInput = z.infer<typeof deleteTxSchema>;

export const setCategoryBudgetSchema = z.object({
  memberId: z.string().uuid(),
  categoryType: nonEmptyTrimmed("categoryType", 80),
  budgetCents: z.number().int().min(0).max(MAX_AMOUNT_CENTS),
});

export type SetCategoryBudgetInput = z.infer<typeof setCategoryBudgetSchema>;
