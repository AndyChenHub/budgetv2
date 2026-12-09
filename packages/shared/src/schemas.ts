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

export const normalizeCategoryName = (raw: string): string =>
  raw.trim().replace(/\s+/g, " ").toUpperCase();

const categoryNameSchema = z
  .string()
  .transform(normalizeCategoryName)
  .pipe(
    z
      .string()
      .min(1, "Category name is required")
      .max(40, "Category name must be 40 characters or fewer")
      .refine(
        (name) => name !== "INCOME",
        "Income is reserved for logged income entries",
      ),
  );

export const MAX_AMOUNT_CENTS = 99_999_999_99;
export const PROTECTED_CATEGORY = "UNCATEGORISED";
export const INCOME_CATEGORY = "INCOME";
export const MAX_HOUSEHOLD_CATEGORIES = 30;

export const isIncomeCategory = (raw: string | null | undefined): boolean =>
  (raw ?? "").trim().toUpperCase() === INCOME_CATEGORY;

const rejectPositiveIncome = (
  val: { categoryType: string | null; amountCents: number },
  ctx: z.RefinementCtx,
) => {
  if (isIncomeCategory(val.categoryType) && val.amountCents > 0) {
    ctx.addIssue({
      code: "custom",
      message: "Income entries must have a negative amount",
      path: ["amountCents"],
    });
  }
};

const signedAmountCentsSchema = z
  .number()
  .int()
  .refine(
    (n) => n !== 0 && Math.abs(n) <= MAX_AMOUNT_CENTS,
    "amountCents must be a non-zero integer within supported bounds",
  );

const positiveAmountCentsSchema = z
  .number()
  .int()
  .min(1, "Amount must be greater than $0.00")
  .max(MAX_AMOUNT_CENTS, "Amount exceeds supported maximum");

export const budgetScopeSchema = z.enum(["personal", "together"]);
export const recurringItemKindSchema = z.enum(["expense", "income"]);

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

export const CATEGORY_ICON_KEYS = [
  "basket-outline",
  "cart-outline",
  "restaurant-outline",
  "cafe-outline",
  "fast-food-outline",
  "wine-outline",
  "bag-handle-outline",
  "shirt-outline",
  "gift-outline",
  "pricetag-outline",
  "home-outline",
  "bed-outline",
  "flash-outline",
  "water-outline",
  "wifi-outline",
  "hammer-outline",
  "leaf-outline",
  "car-outline",
  "train-outline",
  "airplane-outline",
  "bicycle-outline",
  "film-outline",
  "musical-notes-outline",
  "game-controller-outline",
  "book-outline",
  "ticket-outline",
  "sparkles-outline",
  "fitness-outline",
  "medkit-outline",
  "heart-outline",
  "paw-outline",
  "happy-outline",
  "school-outline",
  "briefcase-outline",
  "laptop-outline",
  "phone-portrait-outline",
  "card-outline",
  "cash-outline",
  "shield-checkmark-outline",
  "receipt-outline",
  "ellipsis-horizontal-circle-outline",
] as const;

export type CategoryIconKey = (typeof CATEGORY_ICON_KEYS)[number];

export const categoryColorSchema = z
  .string()
  .trim()
  .regex(/^#[0-9A-Fa-f]{6}$/, "Category colour must be a #RRGGBB hex value")
  .transform((hex) => hex.toUpperCase());

export const categoryIconSchema = z.enum(CATEGORY_ICON_KEYS);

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

export const approveInboxTxSchema = z
  .object({
    transactionId: z.guid(),
    expectedVersion: z.number().int().positive(),
    txDate: isoDateSchema,
    description: nonEmptyTrimmed("description", 200),
    categoryType: nonEmptyTrimmed("categoryType", 80),
    amountCents: signedAmountCentsSchema,
    budgetScope: budgetScopeSchema.default("personal"),
    idempotencyKey: z.guid(),
  })
  .superRefine(rejectPositiveIncome);

export type ApproveInboxTxInput = z.input<typeof approveInboxTxSchema>;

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
    budgetScope: budgetScopeSchema.default("personal"),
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
    rejectPositiveIncome(val, ctx);
  });

export type CreateManualTxInput = z.input<typeof createManualTxSchema>;

export const editLoggedTxSchema = z
  .object({
    transactionId: z.guid(),
    expectedVersion: z.number().int().positive(),
    txDate: isoDateSchema,
    description: nonEmptyTrimmed("description", 200),
    categoryType: nonEmptyTrimmed("categoryType", 80),
    amountCents: signedAmountCentsSchema,
    budgetScope: budgetScopeSchema.optional(),
    idempotencyKey: z.guid(),
  })
  .superRefine(rejectPositiveIncome);

export type EditLoggedTxInput = z.input<typeof editLoggedTxSchema>;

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

export const setSharedCategoryBudgetSchema = z.object({
  householdId: z.guid(),
  categoryType: nonEmptyTrimmed("categoryType", 80),
  budgetCents: z.number().int().min(0).max(MAX_AMOUNT_CENTS),
});

export type SetSharedCategoryBudgetInput = z.infer<
  typeof setSharedCategoryBudgetSchema
>;

export const addCategorySchema = z.object({
  householdId: z.guid(),
  name: categoryNameSchema,
  color: categoryColorSchema.nullable().optional(),
  icon: categoryIconSchema.nullable().optional(),
});

export type AddCategoryInput = z.input<typeof addCategorySchema>;

export const renameCategorySchema = z.object({
  householdId: z.guid(),
  oldName: nonEmptyTrimmed("Current category", 80),
  newName: categoryNameSchema,
  color: categoryColorSchema.nullable().optional(),
  icon: categoryIconSchema.nullable().optional(),
});

export type RenameCategoryInput = z.input<typeof renameCategorySchema>;

export const setCategoryStyleSchema = z.object({
  householdId: z.guid(),
  categoryType: nonEmptyTrimmed("Category", 80),
  color: categoryColorSchema.nullable().optional(),
  icon: categoryIconSchema.nullable().optional(),
});

export type SetCategoryStyleInput = z.input<typeof setCategoryStyleSchema>;

export const deleteCategorySchema = z.object({
  householdId: z.guid(),
  name: nonEmptyTrimmed("Category", 80),
});

export type DeleteCategoryInput = z.input<typeof deleteCategorySchema>;

export const reorderCategoriesSchema = z.object({
  householdId: z.guid(),
  categories: z
    .array(nonEmptyTrimmed("Category", 80))
    .min(1, "At least one category is required")
    .max(MAX_HOUSEHOLD_CATEGORIES),
});

export type ReorderCategoriesInput = z.input<typeof reorderCategoriesSchema>;

export const setYearlySavingsGoalSchema = z.object({
  householdId: z.guid(),
  name: nonEmptyTrimmed("Goal name", 60),
  targetCents: z.number().int().min(100).max(MAX_AMOUNT_CENTS),
  savedOverrideCents: z
    .number()
    .int()
    .min(0)
    .max(MAX_AMOUNT_CENTS)
    .nullable()
    .default(null),
  scope: z
    .string()
    .trim()
    .refine(
      (v) => v === "all" || v === "together" || z.guid().safeParse(v).success,
      "Invalid yearly savings goal scope",
    )
    .default("all"),
});

export type SetYearlySavingsGoalInput = z.input<typeof setYearlySavingsGoalSchema>;

export const upsertRecurringItemSchema = z
  .object({
    householdId: z.guid(),
    id: z.guid().nullable().optional(),
    kind: recurringItemKindSchema,
    budgetScope: budgetScopeSchema.default("personal"),
    name: nonEmptyTrimmed("Name", 120),
    categoryType: z
      .string()
      .transform((s) => s.trim())
      .pipe(z.string().max(80))
      .transform((s) => (s.length > 0 ? s : null))
      .nullable()
      .optional(),
    amountCents: positiveAmountCentsSchema,
    isActive: z.boolean().default(true),
  })
  .transform((val) => ({
    ...val,
    id: val.id ?? null,
    categoryType: val.kind === "income" ? null : (val.categoryType ?? null),
  }));

export type UpsertRecurringItemInput = z.input<typeof upsertRecurringItemSchema>;

export const deleteRecurringItemSchema = z.object({
  itemId: z.guid(),
});

export type DeleteRecurringItemInput = z.infer<typeof deleteRecurringItemSchema>;

const sha256HexSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[0-9a-f]{64}$/, "Must be a 64-character lowercase SHA-256 hex digest");

export const MAX_BANK_STATEMENT_IMPORT_ITEMS = 2000;
export const MAX_BANK_STATEMENT_BATCH_SIZE = 2000;

export const bankStatementItemSchema = z.object({
  txDate: isoDateSchema,
  description: nonEmptyTrimmed("description", 200),
  merchantRaw: z
    .string()
    .transform((s) => s.trim())
    .pipe(z.string().max(200))
    .transform((s) => (s.length > 0 ? s : null))
    .nullable()
    .optional(),
  amountCents: signedAmountCentsSchema,
  cardLabel: z
    .string()
    .transform((s) => s.trim())
    .pipe(z.string().max(100))
    .transform((s) => (s.length > 0 ? s : null))
    .nullable()
    .optional(),
  ingestDedupeKey: sha256HexSchema,
  /** Client-excluded exact duplicate marker passed solely to reserve its matched DB row in multiset dedupe. */
  skipInsert: z.boolean().optional(),
});

export type BankStatementItemInput = z.input<typeof bankStatementItemSchema>;
export type ParsedBankStatementItemInput = z.output<typeof bankStatementItemSchema>;

export const importBankStatementSchema = z
  .object({
    householdId: z.guid(),
    memberId: z.guid(),
    items: z
      .array(bankStatementItemSchema)
      .min(1, "Select at least one transaction to import")
      .max(
        MAX_BANK_STATEMENT_IMPORT_ITEMS * 2,
        `Statements are limited to ${MAX_BANK_STATEMENT_IMPORT_ITEMS} transactions per import`,
      ),
  })
  .superRefine((val, ctx) => {
    const insertCount = val.items.filter((i) => !i.skipInsert).length;
    if (insertCount < 1) {
      ctx.addIssue({
        code: "custom",
        message: "Select at least one transaction to import",
        path: ["items"],
      });
    } else if (insertCount > MAX_BANK_STATEMENT_IMPORT_ITEMS) {
      ctx.addIssue({
        code: "custom",
        message: `Statements are limited to ${MAX_BANK_STATEMENT_IMPORT_ITEMS} transactions per import`,
        path: ["items"],
      });
    }
  });

export type ImportBankStatementInput = z.input<typeof importBankStatementSchema>;
