import { z } from "zod";
import { isValidIsoDate } from "./date";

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
  transactionId: z.guid(),
  expectedVersion: z.number().int().positive(),
  txDate: isoDateSchema,
  description: nonEmptyTrimmed("description", 200),
  categoryType: nonEmptyTrimmed("categoryType", 80),
  amountCents: signedAmountCentsSchema,
  idempotencyKey: z.guid(),
});

export type ApproveInboxTxInput = z.infer<typeof approveInboxTxSchema>;

export const dismissInboxTxSchema = z.object({
  transactionId: z.guid(),
  expectedVersion: z.number().int().positive(),
  idempotencyKey: z.guid(),
});

export type DismissInboxTxInput = z.infer<typeof dismissInboxTxSchema>;

export const createManualTxSchema = z
  .object({
    householdId: z.guid(),
    memberId: z.guid(),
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
    clientMutationId: z.guid(),
  })
  .superRefine((val, ctx) => {
    if (
      val.status === "logged" &&
      (!val.categoryType || val.categoryType.length === 0)
    ) {
      ctx.addIssue({
        code: "custom",
        message: "categoryType is required when creating a logged transaction",
        path: ["categoryType"],
      });
    }
  });

export type CreateManualTxInput = z.infer<typeof createManualTxSchema>;

export const editLoggedTxSchema = z.object({
  transactionId: z.guid(),
  expectedVersion: z.number().int().positive(),
  txDate: isoDateSchema,
  description: nonEmptyTrimmed("description", 200),
  categoryType: nonEmptyTrimmed("categoryType", 80),
  amountCents: signedAmountCentsSchema,
  idempotencyKey: z.guid(),
});

export type EditLoggedTxInput = z.infer<typeof editLoggedTxSchema>;

export const deleteTxSchema = z.object({
  transactionId: z.guid(),
  expectedVersion: z.number().int().positive(),
  idempotencyKey: z.guid(),
});

export type DeleteTxInput = z.infer<typeof deleteTxSchema>;

export const setCategoryBudgetSchema = z.object({
  memberId: z.guid(),
  categoryType: nonEmptyTrimmed("categoryType", 80),
  budgetCents: z.number().int().min(0).max(MAX_AMOUNT_CENTS),
});

export type SetCategoryBudgetInput = z.infer<typeof setCategoryBudgetSchema>;
