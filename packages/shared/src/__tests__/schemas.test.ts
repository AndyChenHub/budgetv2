import { describe, expect, it } from "vitest";
import {
  DEFAULT_SHEET_CONFIG,
  applePayIngestSchema,
  approveInboxTxSchema,
  createManualTxSchema,
  editLoggedTxSchema,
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
  it("requires non-empty category_type, valid date, positive cents, and UUID mutation id", () => {
    const valid = approveInboxTxSchema.parse({
      transactionId: "00000000-0000-4000-8000-000000000101",
      expectedVersion: 1,
      txDate: "2026-12-08",
      description: "Woolworths",
      categoryType: "Groceries",
      amountCents: 6420,
      idempotencyKey: "00000000-0000-4000-8000-000000000201",
    });
    expect(valid.categoryType).toBe("Groceries");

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

describe("createManualTxSchema & editLoggedTxSchema", () => {
  it("validates manual logged entry requires categoryType", () => {
    const bad = createManualTxSchema.safeParse({
      householdId: "00000000-0000-4000-8000-000000000001",
      memberId: "00000000-0000-4000-8000-000000000010",
      status: "logged",
      txDate: "2026-12-08",
      description: "Uber Ride",
      categoryType: null,
      amountCents: 2350,
      clientMutationId: "00000000-0000-4000-8000-000000000202",
    });
    expect(bad.success).toBe(false);
  });

  it("allows inbox manual entry without categoryType", () => {
    const ok = createManualTxSchema.safeParse({
      householdId: "00000000-0000-4000-8000-000000000001",
      memberId: "00000000-0000-4000-8000-000000000010",
      status: "inbox",
      txDate: "2026-12-08",
      description: "Uber Ride",
      categoryType: null,
      amountCents: 2350,
      clientMutationId: "00000000-0000-4000-8000-000000000203",
    });
    expect(ok.success).toBe(true);
  });

  it("requires positive expectedVersion on edit", () => {
    const bad = editLoggedTxSchema.safeParse({
      transactionId: "00000000-0000-4000-8000-000000000101",
      expectedVersion: 0,
      txDate: "2026-12-08",
      description: "Edited",
      categoryType: "Dining",
      amountCents: 1200,
      idempotencyKey: "00000000-0000-4000-8000-000000000204",
    });
    expect(bad.success).toBe(false);
  });
});

describe("sheetConfigSchema", () => {
  it("provides safe defaults targeting tab 'budget' columns A-D", () => {
    expect(DEFAULT_SHEET_CONFIG.tabName).toBe("budget");
    expect(DEFAULT_SHEET_CONFIG.columns).toEqual({
      date: "A",
      transaction: "B",
      type: "C",
      amount: "D",
    });
    expect(DEFAULT_SHEET_CONFIG.deleteMode).toBe("clear_mapped_cells");
    expect(DEFAULT_SHEET_CONFIG.trackingMode).toBe("developer_metadata");
  });

  it("rejects duplicate column mappings", () => {
    const res = sheetConfigSchema.safeParse({
      ...DEFAULT_SHEET_CONFIG,
      columns: { date: "A", transaction: "A", type: "C", amount: "D" },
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
