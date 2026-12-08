import { describe, expect, it } from "vitest";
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
    expect(approved.syncStatus).toBe("synced");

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

  it("dismisses inbox item without marking synced, and soft-deletes logged item", async () => {
    const repo = new DemoBudgetRepository();
    const list = await repo.listTransactions();
    const inbox = list.find((t) => t.status === "inbox")!;
    const dismissed = await repo.dismissInboxTx({
      transactionId: inbox.id,
      expectedVersion: inbox.version,
      idempotencyKey: "00000000-0000-4000-8000-000000009030",
    });
    expect(dismissed.status).toBe("dismissed");
    expect(dismissed.syncStatus).toBe("not_synced");

    const logged = list.find((t) => t.status === "logged")!;
    const deleted = await repo.deleteTx({
      transactionId: logged.id,
      expectedVersion: logged.version,
      idempotencyKey: "00000000-0000-4000-8000-000000009031",
    });
    expect(deleted.status).toBe("deleted");
  });

  it("edits logged tx with version check, retries failed sync, and simulates Apple Pay tap", async () => {
    const repo = new DemoBudgetRepository();
    const members = await repo.listMembers();
    expect(members.map((m) => m.sheetCode)).toEqual(["AQ", "AC"]);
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
    const failed = list.find((t) => t.syncStatus === "failed")!;
    expect(await repo.retrySync(failed.id)).toBe(true);
    expect(await repo.retrySync(failed.id)).toBe(false);

    const edited = await repo.editLoggedTx({
      transactionId: failed.id,
      expectedVersion: failed.version,
      txDate: "2026-12-06",
      description: "Updated Dinner",
      categoryType: "Dining",
      amountCents: 8100,
      idempotencyKey: "00000000-0000-4000-8000-000000009040",
    });
    expect(edited.version).toBe(failed.version + 1);
    expect(edited.amountCents).toBe(8100);

    // Exact retry returns committed row
    const replay = await repo.editLoggedTx({
      transactionId: failed.id,
      expectedVersion: failed.version,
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
        transactionId: failed.id,
        expectedVersion: failed.version,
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

    // Imported historical sheet rows can be edited & deleted; pullFromSheets is idempotent.
    const pulledFirst = await repo.pullFromSheets();
    expect(pulledFirst.inserted).toBe(1);
    expect(pulledFirst.months.length).toBeGreaterThanOrEqual(5);
    const pulledSecond = await repo.pullFromSheets();
    expect(pulledSecond.inserted).toBe(0);

    const sheetRow = (await repo.listTransactions()).find(
      (t) => t.source === "sheet_import",
    )!;
    expect(sheetRow).toBeDefined();
    const editedSheet = await repo.editLoggedTx({
      transactionId: sheetRow.id,
      expectedVersion: sheetRow.version,
      txDate: "2026-08-19",
      description: "Edited Historical Entry",
      categoryType: "GROCERIES",
      amountCents: 4250,
      idempotencyKey: "00000000-0000-4000-8000-000000009098",
    });
    expect(editedSheet.source).toBe("manual");
    expect(editedSheet.txDate).toBe("2026-08-19");
    expect(editedSheet.description).toBe("Edited Historical Entry");
    expect(editedSheet.categoryType).toBe("GROCERIES");
    expect(editedSheet.amountCents).toBe(4250);
    expect(editedSheet.version).toBe(sheetRow.version + 1);

    const deletedSheet = await repo.deleteTx({
      transactionId: editedSheet.id,
      expectedVersion: editedSheet.version,
      idempotencyKey: "00000000-0000-4000-8000-000000009097",
    });
    expect(deletedSheet.status).toBe("deleted");
    expect(deletedSheet.version).toBe(editedSheet.version + 1);
  });
});

import type { SupabaseClient } from "@supabase/supabase-js";
import { vi } from "vitest";
import { SupabaseBudgetRepository } from "../repository";
import { getAppEnv, getSupabaseClient } from "../supabase";

const SAMPLE_RPC_ROW = {
  id: "00000000-0000-4000-8000-000000001111",
  sheet_seq: 7,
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
  sync_status: "pending",
  sync_error: null,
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
                  sheet_config: { tabName: "budget" },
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
    expect(created.syncStatus).toBe("pending");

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
    expect(budgeted.sheetCode).toBe("AQ");
    expect(budgeted.categoryBudgets.GROCERIES).toBe(45000);
    expect(await repo.retrySync(SAMPLE_RPC_ROW.id)).toBe(true);
    await expect(repo.retrySync("not-a-uuid")).rejects.toThrow("UUID");

    const unsub = repo.subscribe(() => undefined);
    unsub();
    expect(removeChannel).toHaveBeenCalledOnce();
  });

  it("invokes pull-sheets edge function and validates summary shape", async () => {
    const invoke = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          tabsScanned: 12,
          tabsSkipped: 0,
          months: ["2026-12", "2026-11"],
          inserted: 15,
          restored: 0,
          removed: 1,
          activeImported: 14,
          skippedAppTagged: 2,
          warnings: [],
        },
        error: null,
      })
      .mockResolvedValueOnce({
        data: null,
        error: { message: "Forbidden" },
      });

    const client = {
      functions: { invoke },
    } as unknown as SupabaseClient;

    const repo = new SupabaseBudgetRepository(
      client,
      "00000000-0000-4000-8000-000000000001",
    );
    const res = await repo.pullFromSheets(["2026-12"]);
    expect(res.tabsScanned).toBe(12);
    expect(res.inserted).toBe(15);
    expect(invoke).toHaveBeenCalledWith("pull-sheets", {
      body: { months: ["2026-12"] },
    });
    await expect(repo.pullFromSheets()).rejects.toThrow("Forbidden");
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
});
