import { describe, expect, it } from "vitest";
import {
  DEFAULT_CATEGORIES,
  DEFAULT_SHEET_CONFIG,
  applePayIngestSchema,
  approveInboxTxSchema,
  createManualTxSchema,
  editLoggedTxSchema,
  setCategoryBudgetSchema,
  sheetConfigSchema,
} from "../schemas";

describe("applePayIngestSchema", () => {
  it("accepts Apple Pay Shortcut payload with string or numeric amount", () => {
    const parsed = applePayIngestSchema.parse({
      merchant: "Coles Express",
      amount: "$52.40",
      card_label: "Mastercard Debit",
      occurred_at: "2026-12-08T10:00:00+11:00",
    });
    expect(parsed.merchant).toBe("Coles Express");
    expect(parsed.amount).toBe("$52.40");
  });

  it("rejects empty merchant", () => {
    const res = applePayIngestSchema.safeParse({
      merchant: "   ",
      amount: "$10.00",
      occurred_at: "2026-12-08T10:00:00Z",
    });
    expect(res.success).toBe(false);
  });
});

describe("approveInboxTxSchema", () => {
  it("requires non-empty categoryType, valid date, non-zero cents (incl. refunds), and UUID mutation id", () => {
    const valid = approveInboxTxSchema.parse({
      transactionId: "00000000-0000-4000-8000-000000000101",
      expectedVersion: 1,
      txDate: "2026-12-08",
      description: "Woolworths",
      categoryType: "GROCERIES",
      amountCents: 6420,
      idempotencyKey: "00000000-0000-4000-8000-000000000201",
    });
    expect(valid.categoryType).toBe("GROCERIES");

    const refund = approveInboxTxSchema.safeParse({
      ...valid,
      description: "Credit Voucher",
      categoryType: "SHOPPING",
      amountCents: -1599,
    });
    expect(refund.success).toBe(true);

    const zero = approveInboxTxSchema.safeParse({ ...valid, amountCents: 0 });
    expect(zero.success).toBe(false);

    const missingCategory = approveInboxTxSchema.safeParse({
      ...valid,
      categoryType: "   ",
    });
    expect(missingCategory.success).toBe(false);

    const invalidDate = approveInboxTxSchema.safeParse({
      ...valid,
      txDate: "2026-02-30",
    });
    expect(invalidDate.success).toBe(false);
  });
});

describe("createManualTxSchema, editLoggedTxSchema & setCategoryBudgetSchema", () => {
  it("validates manual logged entry requires categoryType", () => {
    const bad = createManualTxSchema.safeParse({
      householdId: "00000000-0000-4000-8000-000000000001",
      memberId: "00000000-0000-4000-8000-000000000010",
      status: "logged",
      txDate: "2026-12-08",
      description: "Opal",
      categoryType: null,
      amountCents: 2350,
      clientMutationId: "00000000-0000-4000-8000-000000000202",
    });
    expect(bad.success).toBe(false);
  });

  it("allows inbox manual entry without categoryType and negative refunds when logged", () => {
    const okInbox = createManualTxSchema.safeParse({
      householdId: "00000000-0000-4000-8000-000000000001",
      memberId: "00000000-0000-4000-8000-000000000010",
      status: "inbox",
      txDate: "2026-12-08",
      description: "Opal",
      categoryType: null,
      amountCents: 2350,
      clientMutationId: "00000000-0000-4000-8000-000000000203",
    });
    expect(okInbox.success).toBe(true);

    const okRefund = createManualTxSchema.safeParse({
      householdId: "00000000-0000-4000-8000-000000000001",
      memberId: "00000000-0000-4000-8000-000000000010",
      status: "logged",
      txDate: "2026-12-08",
      description: "Refund",
      categoryType: "SHOPPING",
      amountCents: -1599,
      clientMutationId: "00000000-0000-4000-8000-000000000205",
    });
    expect(okRefund.success).toBe(true);
  });

  it("requires positive expectedVersion on edit", () => {
    const bad = editLoggedTxSchema.safeParse({
      transactionId: "00000000-0000-4000-8000-000000000101",
      expectedVersion: 0,
      txDate: "2026-12-08",
      description: "Edited",
      categoryType: "DINING OUT",
      amountCents: 1200,
      idempotencyKey: "00000000-0000-4000-8000-000000000204",
    });
    expect(bad.success).toBe(false);
  });

  it("validates setCategoryBudgetSchema with non-negative integer cents", () => {
    expect(
      setCategoryBudgetSchema.safeParse({
        memberId: "00000000-0000-4000-8000-000000000010",
        categoryType: "GROCERIES",
        budgetCents: 40000,
      }).success,
    ).toBe(true);
    expect(
      setCategoryBudgetSchema.safeParse({
        memberId: "00000000-0000-4000-8000-000000000010",
        categoryType: "SHOPPING",
        budgetCents: 0,
      }).success,
    ).toBe(true);
    expect(
      setCategoryBudgetSchema.safeParse({
        memberId: "00000000-0000-4000-8000-000000000010",
        categoryType: "GROCERIES",
        budgetCents: -100,
      }).success,
    ).toBe(false);
  });
});

describe("sheetConfigSchema", () => {
  it("provides verified workbook defaults (monthly_member routing, J:M columns, 8 uppercase categories)", () => {
    expect(DEFAULT_CATEGORIES).toEqual([
      "SHOPPING",
      "GROCERIES",
      "DINING OUT",
      "ENTERTAINMENT",
      "TRAVEL",
      "PERSONAL CARE",
      "AUTO",
      "UNCATEGORISED",
    ]);
    expect(DEFAULT_SHEET_CONFIG.tabRoutingMode).toBe("monthly_member");
    expect(DEFAULT_SHEET_CONFIG.columns).toEqual({
      date: "J",
      transaction: "K",
      type: "L",
      amount: "M",
    });
    expect(DEFAULT_SHEET_CONFIG.headerRowCount).toBe(37);
    expect(DEFAULT_SHEET_CONFIG.headerMarker).toBe("DATE");
    expect(DEFAULT_SHEET_CONFIG.footerMarker).toBe("Total");
    expect(DEFAULT_SHEET_CONFIG.autoInsertAboveTotal).toBe(true);
    expect(DEFAULT_SHEET_CONFIG.deleteMode).toBe("clear_mapped_cells");
    expect(DEFAULT_SHEET_CONFIG.trackingMode).toBe("developer_metadata");
    expect(DEFAULT_SHEET_CONFIG.verifiedLayout).toBe(true);
  });

  it("rejects duplicate column mappings", () => {
    const res = sheetConfigSchema.safeParse({
      ...DEFAULT_SHEET_CONFIG,
      columns: { date: "J", transaction: "J", type: "L", amount: "M" },
    });
    expect(res.success).toBe(false);
  });

  it("requires trackingColumn when trackingMode is hidden_column", () => {
    const res = sheetConfigSchema.safeParse({
      ...DEFAULT_SHEET_CONFIG,
      trackingMode: "hidden_column",
    });
    expect(res.success).toBe(false);
  });
});
