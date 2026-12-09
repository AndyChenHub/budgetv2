import { describe, expect, it, vi } from "vitest";
import { OptimisticConcurrencyError } from "@budget-app/shared";
import { DemoBudgetRepository } from "../repository";

describe("DemoBudgetRepository (AC-004, AC-005)", () => {
  it("approves inbox item atomically, bumps version, and deduplicates exact idempotencyKey retry", async () => {
    const repo = new DemoBudgetRepository();
    const initial = await repo.listTransactions();
    const inboxItem = initial.find((t) => t.status === "inbox")!;
    expect(inboxItem).toBeDefined();

    const input = {
      transactionId: inboxItem.id,
      expectedVersion: inboxItem.version,
      txDate: "2026-12-08",
      description: "Sorted Coffee",
      categoryType: "Dining",
      amountCents: 650,
      idempotencyKey: "00000000-0000-4000-8000-000000009001",
    };

    const approved = await repo.approveInboxTx(input);
    expect(approved.status).toBe("logged");
    expect(approved.version).toBe(inboxItem.version + 1);
    expect(approved.categoryType).toBe("Dining");

    // Replaying exact same idempotencyKey returns committed row (NOT false 409!).
    const replay = await repo.approveInboxTx(input);
    expect(replay.id).toBe(approved.id);
    expect(replay.version).toBe(approved.version);

    // Reusing the same idempotencyKey for a different action must fail loudly.
    await expect(
      repo.deleteTx({
        transactionId: approved.id,
        expectedVersion: approved.version,
        idempotencyKey: input.idempotencyKey,
      }),
    ).rejects.toThrow("reused");
  });

  it("throws OptimisticConcurrencyError with winning row when two users triage concurrently", async () => {
    const repo = new DemoBudgetRepository();
    const inboxItem = (await repo.listTransactions()).find((t) => t.status === "inbox")!;

    await repo.approveInboxTx({
      transactionId: inboxItem.id,
      expectedVersion: inboxItem.version,
      txDate: "2026-12-08",
      description: "Member A Edit",
      categoryType: "Groceries",
      amountCents: inboxItem.amountCents,
      idempotencyKey: "00000000-0000-4000-8000-000000009010",
    });

    await expect(
      repo.approveInboxTx({
        transactionId: inboxItem.id,
        expectedVersion: inboxItem.version, // stale!
        txDate: "2026-12-08",
        description: "Member B Edit",
        categoryType: "Dining",
        amountCents: inboxItem.amountCents,
        idempotencyKey: "00000000-0000-4000-8000-000000009011",
      }),
    ).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof OptimisticConcurrencyError &&
        err.latest?.description === "Member A Edit"
      );
    });
  });

  it("creates manual transactions idempotently by clientMutationId", async () => {
    const repo = new DemoBudgetRepository();
    const hh = await repo.getHousehold();
    const members = await repo.listMembers();
    const input = {
      householdId: hh.id,
      memberId: members[0]!.id,
      status: "logged" as const,
      txDate: "2026-12-08",
      description: "Uber Airport",
      categoryType: "Transport",
      amountCents: 4820,
      clientMutationId: "00000000-0000-4000-8000-000000009020",
    };

    const first = await repo.createManualTx(input);
    const second = await repo.createManualTx(input);
    expect(first.id).toBe(second.id);
    const matches = (await repo.listTransactions()).filter((t) => t.id === first.id);
    expect(matches).toHaveLength(1);
  });

  it("dismisses inbox item and soft-deletes logged item", async () => {
    const repo = new DemoBudgetRepository();
    const list = await repo.listTransactions();
    const inbox = list.find((t) => t.status === "inbox")!;
    const dismissed = await repo.dismissInboxTx({
      transactionId: inbox.id,
      expectedVersion: inbox.version,
      idempotencyKey: "00000000-0000-4000-8000-000000009030",
    });
    expect(dismissed.status).toBe("dismissed");

    const logged = list.find((t) => t.status === "logged")!;
    const deleted = await repo.deleteTx({
      transactionId: logged.id,
      expectedVersion: logged.version,
      idempotencyKey: "00000000-0000-4000-8000-000000009031",
    });
    expect(deleted.status).toBe("deleted");
  });

  it("edits logged tx with version check and simulates Apple Pay tap", async () => {
    const repo = new DemoBudgetRepository();
    const members = await repo.listMembers();
    expect(members.map((m) => m.memberCode)).toEqual(["AQ", "AC"]);
    const updatedBudgetMember = await repo.setCategoryBudget({
      memberId: members[0]!.id,
      categoryType: "TRAVEL",
      budgetCents: 25000,
    });
    expect(updatedBudgetMember.categoryBudgets.TRAVEL).toBe(25000);

    const tapped = await repo.simulateApplePayTap(members[0]!.id);
    expect(tapped.status).toBe("inbox");
    expect(tapped.source).toBe("apple_pay_shortcut");

    const list = await repo.listTransactions();
    const existing = list.find((t) => t.status === "logged")!;

    const edited = await repo.editLoggedTx({
      transactionId: existing.id,
      expectedVersion: existing.version,
      txDate: "2026-12-06",
      description: "Updated Dinner",
      categoryType: "Dining",
      amountCents: 8100,
      idempotencyKey: "00000000-0000-4000-8000-000000009040",
    });
    expect(edited.version).toBe(existing.version + 1);
    expect(edited.amountCents).toBe(8100);

    // Exact retry returns committed row
    const replay = await repo.editLoggedTx({
      transactionId: existing.id,
      expectedVersion: existing.version,
      txDate: "2026-12-06",
      description: "Updated Dinner",
      categoryType: "Dining",
      amountCents: 8100,
      idempotencyKey: "00000000-0000-4000-8000-000000009040",
    });
    expect(replay.version).toBe(edited.version);

    // Stale version with new key throws conflict
    await expect(
      repo.editLoggedTx({
        transactionId: existing.id,
        expectedVersion: existing.version,
        txDate: "2026-12-06",
        description: "Stale Edit",
        categoryType: "Dining",
        amountCents: 100,
        idempotencyKey: "00000000-0000-4000-8000-000000009041",
      }),
    ).rejects.toBeInstanceOf(OptimisticConcurrencyError);

    expect(typeof repo.subscribe()).toBe("function");

    const updatedMember = await repo.setCategoryBudget({
      memberId: members[0]!.id,
      categoryType: "GROCERIES",
      budgetCents: 45000,
    });
    expect(updatedMember.categoryBudgets.GROCERIES).toBe(45000);

    // Negative refund creation works cleanly
    const refund = await repo.createManualTx({
      householdId: (await repo.getHousehold()).id,
      memberId: members[0]!.id,
      status: "logged",
      txDate: "2026-12-08",
      description: "Credit Voucher",
      categoryType: "SHOPPING",
      amountCents: -1599,
      clientMutationId: "00000000-0000-4000-8000-000000009099",
    });
    expect(refund.amountCents).toBe(-1599);

    const historyRow = (await repo.listTransactions()).find(
      (t) => t.source === "manual" && t.id !== refund.id,
    )!;
    expect(historyRow).toBeDefined();
    const editedHistory = await repo.editLoggedTx({
      transactionId: historyRow.id,
      expectedVersion: historyRow.version,
      txDate: "2026-08-19",
      description: "Edited Historical Entry",
      categoryType: "GROCERIES",
      amountCents: 4250,
      idempotencyKey: "00000000-0000-4000-8000-000000009098",
    });
    expect(editedHistory.source).toBe("manual");
    expect(editedHistory.txDate).toBe("2026-08-19");
    expect(editedHistory.description).toBe("Edited Historical Entry");
    expect(editedHistory.categoryType).toBe("GROCERIES");
    expect(editedHistory.amountCents).toBe(4250);
    expect(editedHistory.version).toBe(historyRow.version + 1);

    const deletedHistory = await repo.deleteTx({
      transactionId: editedHistory.id,
      expectedVersion: editedHistory.version,
      idempotencyKey: "00000000-0000-4000-8000-000000009097",
    });
    expect(deletedHistory.status).toBe("deleted");
    expect(deletedHistory.version).toBe(editedHistory.version + 1);
  });
});

import type { SupabaseClient } from "@supabase/supabase-js";
import { SupabaseBudgetRepository } from "../repository";
import { getAppEnv, getSupabaseClient } from "../supabase";

const SAMPLE_RPC_ROW = {
  id: "00000000-0000-4000-8000-000000001111",
  household_id: "00000000-0000-4000-8000-000000000001",
  member_id: "00000000-0000-4000-8000-000000000010",
  source: "apple_pay_shortcut",
  status: "logged",
  tx_date: "2026-12-08",
  occurred_at: "2026-12-08T01:00:00Z",
  merchant_raw: "CAFE",
  description: "Cafe",
  category_type: "Dining",
  amount_cents: "1450",
  card_label: "Visa",
  version: 2,
  created_at: "2026-12-08T01:00:00Z",
  updated_at: "2026-12-08T01:01:00Z",
};

describe("SupabaseBudgetRepository contract & env detection", () => {
  it("maps RPC success, conflict, and not_found outcomes cleanly", async () => {
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({ data: { transaction: SAMPLE_RPC_ROW }, error: null })
      .mockResolvedValueOnce({
        data: { outcome: "ok", transaction: SAMPLE_RPC_ROW },
        error: null,
      })
      .mockResolvedValueOnce({
        data: { outcome: "conflict", transaction: SAMPLE_RPC_ROW },
        error: null,
      })
      .mockResolvedValueOnce({
        data: { outcome: "not_found" },
        error: null,
      })
      .mockResolvedValueOnce({
        data: { outcome: "ok", transaction: SAMPLE_RPC_ROW },
        error: null,
      })
      .mockResolvedValueOnce({
        data: { outcome: "ok", transaction: { ...SAMPLE_RPC_ROW, status: "deleted" } },
        error: null,
      })
      .mockResolvedValueOnce({
        data: {
          id: "00000000-0000-4000-8000-000000000010",
          household_id: "00000000-0000-4000-8000-000000000001",
          auth_user_id: null,
          display_name: "Annie",
          sheet_code: "AQ",
          category_budgets: { GROCERIES: 45000 },
          avatar_color: "#0F766E",
          is_active: true,
          created_at: "2026-12-01T00:00:00Z",
        },
        error: null,
      })
      .mockResolvedValueOnce({ data: true, error: null });

    const removeChannel = vi.fn();
    const channelObj = {
      on: vi.fn().mockReturnThis(),
      subscribe: vi.fn().mockReturnThis(),
    };
    const from = vi.fn((table: string) => {
      if (table === "households") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: {
                  id: "00000000-0000-4000-8000-000000000001",
                  name: "Home",
                  currency_code: "AUD",
                  categories: ["Dining"],
                  created_at: "2026-12-01T00:00:00Z",
                },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === "members_public") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                order: async () => ({
                  data: [
                    {
                      id: "m1",
                      household_id: "h1",
                      auth_user_id: null,
                      display_name: "Andy",
                      avatar_color: "#0F766E",
                      is_active: true,
                      created_at: "2026-12-01T00:00:00Z",
                    },
                  ],
                  error: null,
                }),
              }),
            }),
          }),
        };
      }
      return {
        select: () => ({
          eq: () => ({
            in: () => ({
              order: () => ({
                order: () => ({
                  order: () => ({
                    range: async () => ({ data: [SAMPLE_RPC_ROW], error: null }),
                  }),
                }),
              }),
            }),
          }),
        }),
      };
    });

    const client = {
      rpc,
      from,
      channel: vi.fn(() => channelObj),
      removeChannel,
    } as unknown as SupabaseClient;

    const repo = new SupabaseBudgetRepository(
      client,
      "00000000-0000-4000-8000-000000000001",
    );

    expect((await repo.getHousehold())?.name).toBe("Home");
    expect((await repo.listMembers())[0]?.displayName).toBe("Andy");
    expect((await repo.listTransactions())[0]?.amountCents).toBe(1450);

    const created = await repo.createManualTx({
      householdId: "00000000-0000-4000-8000-000000000001",
      memberId: "00000000-0000-4000-8000-000000000010",
      status: "logged",
      txDate: "2026-12-08",
      description: "Cafe",
      categoryType: "Dining",
      amountCents: 1450,
      clientMutationId: "00000000-0000-4000-8000-000000009100",
    });
    expect(created.status).toBe("logged");
    expect(created.amountCents).toBe(1450);

    await repo.approveInboxTx({
      transactionId: SAMPLE_RPC_ROW.id,
      expectedVersion: 1,
      txDate: "2026-12-08",
      description: "Cafe",
      categoryType: "Dining",
      amountCents: 1450,
      idempotencyKey: "00000000-0000-4000-8000-000000009101",
    });

    await expect(
      repo.approveInboxTx({
        transactionId: SAMPLE_RPC_ROW.id,
        expectedVersion: 1,
        txDate: "2026-12-08",
        description: "Cafe",
        categoryType: "Dining",
        amountCents: 1450,
        idempotencyKey: "00000000-0000-4000-8000-000000009102",
      }),
    ).rejects.toBeInstanceOf(OptimisticConcurrencyError);

    await expect(
      repo.dismissInboxTx({
        transactionId: SAMPLE_RPC_ROW.id,
        expectedVersion: 1,
        idempotencyKey: "00000000-0000-4000-8000-000000009103",
      }),
    ).rejects.toThrow("not found");

    await repo.editLoggedTx({
      transactionId: SAMPLE_RPC_ROW.id,
      expectedVersion: 2,
      txDate: "2026-12-08",
      description: "Cafe Updated",
      categoryType: "Dining",
      amountCents: 1450,
      idempotencyKey: "00000000-0000-4000-8000-000000009104",
    });

    const del = await repo.deleteTx({
      transactionId: SAMPLE_RPC_ROW.id,
      expectedVersion: 3,
      idempotencyKey: "00000000-0000-4000-8000-000000009105",
    });
    expect(del.status).toBe("deleted");
    const budgeted = await repo.setCategoryBudget({
      memberId: "00000000-0000-4000-8000-000000000010",
      categoryType: "GROCERIES",
      budgetCents: 45000,
    });
    expect(budgeted.memberCode).toBe("AQ");
    expect(budgeted.categoryBudgets.GROCERIES).toBe(45000);

    const unsub = repo.subscribe(() => undefined);
    unsub();
    expect(removeChannel).toHaveBeenCalledOnce();
    expect(from).toHaveBeenCalledWith("transactions");
  });

  it("returns null from getHousehold when RLS yields zero rows", async () => {
    const client = {
      from: vi.fn(() => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: null, error: null }),
          }),
        }),
      })),
    } as unknown as SupabaseClient;

    const repo = new SupabaseBudgetRepository(
      client,
      "00000000-0000-4000-8000-000000000001",
    );
    expect(await repo.getHousehold()).toBeNull();
  });

  it("paginates transactions beyond a single page and deduplicates overlapping offsets", async () => {
    const row1 = { ...SAMPLE_RPC_ROW, id: "00000000-0000-4000-8000-000000001101" };
    const row2 = { ...SAMPLE_RPC_ROW, id: "00000000-0000-4000-8000-000000001102" };
    const row3 = { ...SAMPLE_RPC_ROW, id: "00000000-0000-4000-8000-000000001103" };
    const range = vi
      .fn()
      .mockResolvedValueOnce({ data: [row1, row2], error: null })
      // Simulate an overlapping row caused by a live insert shifting offsets between pages.
      .mockResolvedValueOnce({ data: [row2, row3], error: null })
      .mockResolvedValueOnce({ data: [], error: null });

    const client = {
      from: vi.fn(() => ({
        select: () => ({
          eq: () => ({
            in: () => ({
              order: () => ({
                order: () => ({
                  order: () => ({ range }),
                }),
              }),
            }),
          }),
        }),
      })),
    } as unknown as SupabaseClient;

    const repo = new SupabaseBudgetRepository(
      client,
      "00000000-0000-4000-8000-000000000001",
      2,
    );
    const txs = await repo.listTransactions();
    expect(txs.map((t) => t.id)).toEqual([row1.id, row2.id, row3.id]);
    expect(range).toHaveBeenNthCalledWith(1, 0, 1);
    expect(range).toHaveBeenNthCalledWith(2, 2, 3);
    expect(range).toHaveBeenNthCalledWith(3, 4, 5);
  });

  it("defaults getAppEnv to demo mode when credentials are absent or placeholders", () => {
    const prevUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
    const prevKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
    const prevDemo = process.env.EXPO_PUBLIC_DEMO_MODE;
    try {
      delete process.env.EXPO_PUBLIC_SUPABASE_URL;
      delete process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
      delete process.env.EXPO_PUBLIC_DEMO_MODE;
      expect(getAppEnv().demoMode).toBe(true);
      expect(() => getSupabaseClient()).toThrow("demo mode");

      process.env.EXPO_PUBLIC_SUPABASE_URL = "https://abcxyz.supabase.co";
      process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9_fake_key";
      expect(getAppEnv().demoMode).toBe(false);
      expect(getAppEnv().ingestWebhookUrl).toBe(
        "https://abcxyz.supabase.co/functions/v1/ingest-apple-pay",
      );
    } finally {
      process.env.EXPO_PUBLIC_SUPABASE_URL = prevUrl;
      process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = prevKey;
      process.env.EXPO_PUBLIC_DEMO_MODE = prevDemo;
    }
  });

  it("supports category CRUD cascade, shared budgets, yearly goal, and recurring items in demo and supabase repos", async () => {
    const { DemoBudgetRepository } = await import("../repository");
    const demo = new DemoBudgetRepository();
    const hhId = "00000000-0000-4000-8000-000000000001";
    const annieId = "00000000-0000-4000-8000-000000000010";

    const added = await demo.addCategory({ householdId: hhId, name: "  pet care " });
    expect(added.categories.at(-2)).toBe("PET CARE");
    expect(added.categories.at(-1)).toBe("UNCATEGORISED");
    await expect(demo.addCategory({ householdId: hhId, name: "Pet Care" })).rejects.toThrow(/already exists/i);

    const budgeted = await demo.setSharedCategoryBudget({
      householdId: hhId,
      categoryType: "PET CARE",
      budgetCents: 18000,
    });
    expect(budgeted.sharedCategoryBudgets["PET CARE"]).toBe(18000);

    const createdTx = await demo.createManualTx({
      householdId: hhId,
      memberId: annieId,
      status: "logged",
      budgetScope: "together",
      txDate: "2026-12-09",
      description: "Vet Visit",
      categoryType: "PET CARE",
      amountCents: 9500,
      clientMutationId: "00000000-0000-4000-8000-000000009901",
    });
    expect(createdTx.budgetScope).toBe("together");

    const renamed = await demo.renameCategory({
      householdId: hhId,
      oldName: "PET CARE",
      newName: "Pets",
    });
    expect(renamed.categories).toContain("PETS");
    expect(renamed.sharedCategoryBudgets.PETS).toBe(18000);
    expect((await demo.listTransactions()).find((t) => t.id === createdTx.id)?.categoryType).toBe("PETS");

    const deleted = await demo.deleteCategory({ householdId: hhId, name: "PETS" });
    expect(deleted.categories).not.toContain("PETS");
    expect((await demo.listTransactions()).find((t) => t.id === createdTx.id)?.categoryType).toBe("UNCATEGORISED");
    await expect(demo.deleteCategory({ householdId: hhId, name: "UNCATEGORISED" })).rejects.toThrow();

    const withGoal = await demo.setYearlySavingsGoal({
      householdId: hhId,
      name: "Deposit 2026",
      targetCents: 2_500_000,
      savedOverrideCents: null,
      scope: "all",
    });
    expect(withGoal.yearlySavingsGoal).toMatchObject({
      name: "Deposit 2026",
      targetCents: 2_500_000,
      scope: "all",
    });

    const rec = await demo.upsertRecurringItem(
      {
        householdId: hhId,
        kind: "expense",
        budgetScope: "together",
        name: "Internet",
        categoryType: "GROCERIES",
        amountCents: 8900,
        isActive: true,
      },
      annieId,
    );
    expect(rec.amountCents).toBe(8900);
    const recUpdated = await demo.upsertRecurringItem({
      householdId: hhId,
      id: rec.id,
      kind: "income",
      budgetScope: "personal",
      name: "Bonus",
      categoryType: "GROCERIES",
      amountCents: 50000,
      isActive: true,
    });
    expect(recUpdated.categoryType).toBeNull();
    await demo.deleteRecurringItem({ itemId: rec.id });
    expect((await demo.listRecurringItems()).some((r) => r.id === rec.id)).toBe(false);

    const completed = await demo.completeMySetup(annieId);
    expect(completed.setupCompletedAt).toBeTruthy();
  });

  it("persists, migrates, updates, and prunes categoryStyles in demo and supabase repos", async () => {
    const { DemoBudgetRepository, SupabaseBudgetRepository } = await import(
      "../repository"
    );
    const demo = new DemoBudgetRepository();
    const hhId = "00000000-0000-4000-8000-000000000001";

    const added = await demo.addCategory({
      householdId: hhId,
      name: "Pets",
      color: "#0d6b4b",
      icon: "paw-outline",
    });
    expect(added.categoryStyles?.PETS).toEqual({
      color: "#0D6B4B",
      icon: "paw-outline",
    });
    // Returned snapshot is cloned so caller mutations cannot corrupt repo state.
    added.categoryStyles!.PETS!.color = "#000000";
    expect((await demo.getHousehold()).categoryStyles?.PETS?.color).toBe("#0D6B4B");

    const renamed = await demo.renameCategory({
      householdId: hhId,
      oldName: "PETS",
      newName: "Fur Babies",
      color: "#6d28d9",
    });
    expect(renamed.categoryStyles?.PETS).toBeUndefined();
    expect(renamed.categoryStyles?.["FUR BABIES"]).toEqual({
      color: "#6D28D9",
      icon: "paw-outline",
    });

    const sameNameUpdated = await demo.renameCategory({
      householdId: hhId,
      oldName: "FUR BABIES",
      newName: "fur babies",
      icon: "heart-outline",
    });
    expect(sameNameUpdated.categoryStyles?.["FUR BABIES"]).toEqual({
      color: "#6D28D9",
      icon: "heart-outline",
    });

    const styledDefault = await demo.setCategoryStyle({
      householdId: hhId,
      categoryType: "UNCATEGORISED",
      color: "#7c4a21",
      icon: "receipt-outline",
    });
    expect(styledDefault.categoryStyles?.UNCATEGORISED).toEqual({
      color: "#7C4A21",
      icon: "receipt-outline",
    });

    await expect(
      demo.setCategoryStyle({
        householdId: hhId,
        categoryType: "MISSING",
        color: "#1B6E30",
      }),
    ).rejects.toThrow(/not found/i);
    await expect(
      demo.setCategoryStyle({
        householdId: hhId,
        categoryType: "GROCERIES",
        color: "not-hex",
      }),
    ).rejects.toThrow();

    const deleted = await demo.deleteCategory({
      householdId: hhId,
      name: "FUR BABIES",
    });
    expect(deleted.categoryStyles?.["FUR BABIES"]).toBeUndefined();

    // Supabase repo passes style RPC arguments and normalizes mapped styles.
    const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
    const fakeHouseholdRow = {
      id: hhId,
      name: "Household",
      currency_code: "AUD",
      categories: ["GROCERIES", "PETS", "UNCATEGORISED"],
      category_styles: {
        pets: { color: "#0d6b4b", icon: "paw-outline" },
        invalid: { color: "nope", icon: "missing-icon" },
      },
      shared_category_budgets: {},
      yearly_savings_goal: {
        name: "Goal",
        targetCents: 100000,
        savedOverrideCents: null,
        scope: "all",
      },
      created_at: "2026-12-01T00:00:00Z",
    };
    const fakeClient = {
      rpc: async (fn: string, args: Record<string, unknown>) => {
        rpcCalls.push({ fn, args });
        return { data: fakeHouseholdRow, error: null };
      },
    } as unknown as ConstructorParameters<typeof SupabaseBudgetRepository>[0];
    const supa = new SupabaseBudgetRepository(fakeClient, hhId);

    const supaAdded = await supa.addCategory({
      householdId: hhId,
      name: "Pets",
      color: "#0d6b4b",
      icon: "paw-outline",
    });
    expect(supaAdded.categoryStyles).toEqual({
      PETS: { color: "#0D6B4B", icon: "paw-outline" },
    });
    await supa.renameCategory({
      householdId: hhId,
      oldName: "PETS",
      newName: "ANIMALS",
      color: "#6d28d9",
      icon: "heart-outline",
    });
    await supa.setCategoryStyle({
      householdId: hhId,
      categoryType: "UNCATEGORISED",
      color: "#7c4a21",
      icon: "receipt-outline",
    });

    expect(rpcCalls).toEqual([
      {
        fn: "add_household_category",
        args: {
          p_household_id: hhId,
          p_name: "PETS",
          p_color: "#0D6B4B",
          p_icon: "paw-outline",
        },
      },
      {
        fn: "rename_household_category",
        args: {
          p_household_id: hhId,
          p_old_name: "PETS",
          p_new_name: "ANIMALS",
          p_color: "#6D28D9",
          p_icon: "heart-outline",
        },
      },
      {
        fn: "set_category_style",
        args: {
          p_household_id: hhId,
          p_category_type: "UNCATEGORISED",
          p_color: "#7C4A21",
          p_icon: "receipt-outline",
        },
      },
    ]);
  });

  it("reorders categories with permutation guard, pins UNCATEGORISED last, and rejects reserved INCOME", async () => {
    const { DemoBudgetRepository, SupabaseBudgetRepository } = await import(
      "../repository"
    );
    const demo = new DemoBudgetRepository();
    const hhId = "00000000-0000-4000-8000-000000000001";
    const original = (await demo.getHousehold()).categories;
    const rotated = [...original.slice(1).reverse(), original[0]!];

    const reordered = await demo.reorderCategories({
      householdId: hhId,
      categories: rotated,
    });
    expect(reordered.categories.at(-1)).toBe("UNCATEGORISED");
    expect(reordered.categories).toHaveLength(original.length);
    expect(reordered.categories[0]).toBe(
      rotated.find((c) => c !== "UNCATEGORISED"),
    );

    await expect(
      demo.reorderCategories({ householdId: hhId, categories: ["GROCERIES"] }),
    ).rejects.toThrow(/every existing/i);
    await expect(
      demo.addCategory({ householdId: hhId, name: "Income" }),
    ).rejects.toThrow(/reserved/i);
    await expect(
      demo.renameCategory({
        householdId: hhId,
        oldName: "GROCERIES",
        newName: "income",
      }),
    ).rejects.toThrow(/reserved/i);

    let captured: { fn: string; args: Record<string, unknown> } | null = null;
    const fakeClient = {
      rpc: async (fn: string, args: Record<string, unknown>) => {
        captured = { fn, args };
        return {
          data: {
            id: hhId,
            name: "Household",
            currency_code: "AUD",
            categories: reordered.categories,
            category_styles: {},
            shared_category_budgets: {},
            yearly_savings_goal: {
              name: "Goal",
              targetCents: 100000,
              savedOverrideCents: null,
              scope: "all",
            },
            created_at: "2026-12-01T00:00:00Z",
          },
          error: null,
        };
      },
    } as unknown as ConstructorParameters<typeof SupabaseBudgetRepository>[0];
    const supa = new SupabaseBudgetRepository(fakeClient, hhId);
    const res = await supa.reorderCategories({
      householdId: hhId,
      categories: reordered.categories,
    });
    expect(res.categories).toEqual(reordered.categories);
    expect(captured).toEqual({
      fn: "reorder_household_categories",
      args: {
        p_household_id: hhId,
        p_categories: reordered.categories,
      },
    });
  });

  it("rejects NaN, fractional, empty, and unsafe integer amount_cents rows (PA25)", async () => {
    const makeTxClient = (amountCents: unknown) =>
      ({
        from: () => ({
          select: () => ({
            eq: () => ({
              in: () => ({
                order: () => ({
                  order: () => ({
                    order: () => ({
                      range: async () => ({
                        data: [{ ...SAMPLE_RPC_ROW, amount_cents: amountCents }],
                        error: null,
                      }),
                    }),
                  }),
                }),
              }),
            }),
          }),
        }),
      }) as unknown as SupabaseClient;

    for (const bad of [Number.NaN, 12.34, "", null, "9007199254740993"]) {
      const repo = new SupabaseBudgetRepository(
        makeTxClient(bad),
        "00000000-0000-4000-8000-000000000001",
      );
      await expect(repo.listTransactions()).rejects.toThrow(/safe integer/i);
    }

    const recClient = {
      from: () => ({
        select: () => ({
          eq: () => ({
            order: async () => ({
              data: [
                {
                  id: "r1",
                  household_id: "h1",
                  member_id: "m1",
                  kind: "expense",
                  budget_scope: "personal",
                  name: "Rent",
                  category_type: null,
                  amount_cents: "not-a-number",
                  is_active: true,
                  created_at: "2026-12-01T00:00:00Z",
                  updated_at: "2026-12-01T00:00:00Z",
                },
              ],
              error: null,
            }),
          }),
        }),
      }),
    } as unknown as SupabaseClient;
    const recRepo = new SupabaseBudgetRepository(
      recClient,
      "00000000-0000-4000-8000-000000000001",
    );
    await expect(recRepo.listRecurringItems()).rejects.toThrow(/safe integer/i);
  });

  it("warns without PII when listTransactions hits MAX_TRANSACTION_PAGES (PA7)", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      let idx = 0;
      const client = {
        from: () => ({
          select: () => ({
            eq: () => ({
              in: () => ({
                order: () => ({
                  order: () => ({
                    order: () => ({
                      range: async () => {
                        idx += 1;
                        return {
                          data: [{ ...SAMPLE_RPC_ROW, id: `row-${idx}` }],
                          error: null,
                        };
                      },
                    }),
                  }),
                }),
              }),
            }),
          }),
        }),
      } as unknown as SupabaseClient;
      const repo = new SupabaseBudgetRepository(
        client,
        "00000000-0000-4000-8000-000000000001",
        1,
      );
      const rows = await repo.listTransactions();
      expect(rows).toHaveLength(20);
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(String(warnSpy.mock.calls[0]?.[0])).toMatch(/MAX_TRANSACTION_PAGES/);
      expect(String(warnSpy.mock.calls[0]?.[0])).not.toContain(
        "00000000-0000-4000-8000-000000000001",
      );
    } finally {
      warnSpy.mockRestore();
    }
  });
});
