import { describe, expect, it } from "vitest";
import type { BudgetTransaction } from "@budget-app/shared";
import {
  buildTransactionSections,
  canChangeBudgetScope,
  canEditRecurringItem,
  canEditTransaction,
  countAllUnsorted,
  countUnsortedForMember,
  filterMemberTransactions,
  getMemberAvailableMonths,
} from "../transactions";

function makeTx(partial: Partial<BudgetTransaction>): BudgetTransaction {
  return {
    id: "tx-1",
    householdId: "h1",
    memberId: "m1",
    source: "apple_pay_shortcut",
    status: "logged",
    budgetScope: "personal",
    txDate: "2026-12-08",
    occurredAt: "2026-12-08T01:00:00Z",
    merchantRaw: "MERCHANT",
    description: "Merchant",
    categoryType: "GROCERIES",
    amountCents: 1500,
    cardLabel: "Visa Debit",
    version: 1,
    createdAt: "2026-12-08T01:00:00Z",
    updatedAt: "2026-12-08T01:00:00Z",
    ...partial,
  };
}

const SAMPLE_TXS: BudgetTransaction[] = [
  makeTx({
    id: "annie-unsorted-dec",
    memberId: "m1",
    status: "inbox",
    txDate: "2026-12-08",
    description: "Corner Cafe",
    categoryType: null,
    amountCents: 650,
    cardLabel: "Everyday Visa",
  }),
  makeTx({
    id: "annie-unsorted-nov",
    memberId: "m1",
    status: "inbox",
    txDate: "2026-11-30",
    description: "Transit Topup",
    categoryType: null,
    amountCents: 2000,
    cardLabel: "Apple Card",
  }),
  makeTx({
    id: "annie-logged-groceries",
    memberId: "m1",
    status: "logged",
    txDate: "2026-12-07",
    description: "Fresh Market",
    categoryType: "GROCERIES",
    amountCents: 8450,
  }),
  makeTx({
    id: "annie-logged-refund",
    memberId: "m1",
    status: "logged",
    txDate: "2026-12-06",
    description: "Online Store Refund",
    categoryType: "SHOPPING",
    amountCents: -1950,
  }),
  makeTx({
    id: "annie-logged-oct",
    memberId: "m1",
    status: "logged",
    txDate: "2026-10-14",
    description: "Pharmacy",
    categoryType: "PERSONAL CARE",
    amountCents: 1200,
  }),
  makeTx({
    id: "annie-dismissed",
    memberId: "m1",
    status: "dismissed",
    txDate: "2026-09-01",
    description: "Declined Tap",
    categoryType: null,
    amountCents: 500,
  }),
  makeTx({
    id: "andrew-unsorted",
    memberId: "m2",
    status: "inbox",
    txDate: "2026-12-08",
    description: "Andrew Coffee",
    categoryType: null,
    amountCents: 550,
  }),
  makeTx({
    id: "andrew-logged-dec",
    memberId: "m2",
    status: "logged",
    txDate: "2026-12-07",
    description: "Andrew Groceries",
    categoryType: "GROCERIES",
    amountCents: 4200,
  }),
  makeTx({
    id: "andrew-logged",
    memberId: "m2",
    status: "logged",
    txDate: "2026-08-12",
    description: "Andrew Fuel",
    categoryType: "AUTO",
    amountCents: 7500,
  }),
];

describe("transactions personal scoping & filtering helpers", () => {
  it("counts unsorted transactions accurately for a single member and household-wide", () => {
    expect(countUnsortedForMember(SAMPLE_TXS, "m1")).toBe(2);
    expect(countUnsortedForMember(SAMPLE_TXS, "m2")).toBe(1);
    expect(countUnsortedForMember(SAMPLE_TXS, "unknown")).toBe(0);
    expect(countUnsortedForMember(SAMPLE_TXS, null)).toBe(0);
    expect(countAllUnsorted(SAMPLE_TXS)).toBe(3);
  });

  it("lists unique descending months only for the active member's active transactions", () => {
    expect(getMemberAvailableMonths(SAMPLE_TXS, "m1", "2026-12")).toEqual([
      "2026-12",
      "2026-11",
      "2026-10",
    ]);
    expect(getMemberAvailableMonths(SAMPLE_TXS, "m2", "2026-12")).toEqual([
      "2026-12",
      "2026-08",
    ]);
    expect(getMemberAvailableMonths(SAMPLE_TXS, null, "2026-12")).toEqual([
      "2026-12",
    ]);
  });

  it("returns empty view when memberId is null", () => {
    const view = filterMemberTransactions(SAMPLE_TXS, {
      memberId: null,
      monthKey: "2026-12",
      statusFilter: "all",
      category: "All",
      query: "",
    });
    expect(view).toEqual({
      unsorted: [],
      logged: [],
      allUnsortedCount: 0,
      unsortedTotalCents: 0,
      loggedNetTotalCents: 0,
    });
    expect(buildTransactionSections(view)).toEqual([]);
  });

  it("never leaks other household members' transactions in 'all' mode and pins cross-month unsorted taps", () => {
    const view = filterMemberTransactions(SAMPLE_TXS, {
      memberId: "m1",
      monthKey: "2026-12",
      statusFilter: "all",
      category: "All",
      query: "",
    });

    expect(view.allUnsortedCount).toBe(2);
    expect(view.unsorted.map((t) => t.id)).toEqual([
      "annie-unsorted-dec",
      "annie-unsorted-nov",
    ]);
    expect(view.unsortedTotalCents).toBe(2650);
    expect(view.logged.map((t) => t.id)).toEqual([
      "annie-logged-groceries",
      "annie-logged-refund",
    ]);
    expect(view.loggedNetTotalCents).toBe(6500);

    const sections = buildTransactionSections(view);
    expect(sections.map((s) => s.key)).toEqual(["unsorted", "logged"]);
    expect(sections[0]).toMatchObject({
      key: "unsorted",
      title: "To Sort",
      count: 2,
      totalCents: 2650,
    });
    expect(sections[1]).toMatchObject({
      key: "logged",
      title: "Logged",
      count: 2,
      totalCents: 6500,
    });
  });

  it("omits unsorted items when filtering by a specific category in 'all' mode", () => {
    const view = filterMemberTransactions(SAMPLE_TXS, {
      memberId: "m1",
      monthKey: "2026-12",
      statusFilter: "all",
      category: "GROCERIES",
      query: "",
    });

    expect(view.allUnsortedCount).toBe(2);
    expect(view.unsorted).toEqual([]);
    expect(view.logged.map((t) => t.id)).toEqual(["annie-logged-groceries"]);
    expect(buildTransactionSections(view).map((s) => s.key)).toEqual(["logged"]);
  });

  it("supports 'unsorted' statusFilter across months with cardLabel & description search", () => {
    const byCard = filterMemberTransactions(SAMPLE_TXS, {
      memberId: "m1",
      monthKey: "2026-10",
      statusFilter: "unsorted",
      category: "GROCERIES", // ignored in unsorted view
      query: "  apple card ",
    });

    expect(byCard.logged).toEqual([]);
    expect(byCard.unsorted.map((t) => t.id)).toEqual(["annie-unsorted-nov"]);
    expect(byCard.unsortedTotalCents).toBe(2000);
    expect(byCard.allUnsortedCount).toBe(2);
    expect(buildTransactionSections(byCard).map((s) => s.key)).toEqual([
      "unsorted",
    ]);
  });

  it("supports 'logged' statusFilter with month, category, and query matching description or category", () => {
    const byCatText = filterMemberTransactions(SAMPLE_TXS, {
      memberId: "m1",
      monthKey: "2026-12",
      statusFilter: "logged",
      category: "All",
      query: "shopping",
    });

    expect(byCatText.unsorted).toEqual([]);
    expect(byCatText.logged.map((t) => t.id)).toEqual(["annie-logged-refund"]);
    expect(byCatText.loggedNetTotalCents).toBe(-1950);
  });

  it("enforces Personal vs Together edit, scope-change, and recurring permissions", () => {
    const ownPersonal = makeTx({ memberId: "m1", status: "logged", budgetScope: "personal" });
    const partnerPersonal = makeTx({ memberId: "m2", status: "logged", budgetScope: "personal" });
    const partnerTogether = makeTx({ memberId: "m2", status: "logged", budgetScope: "together" });
    const partnerInbox = makeTx({ memberId: "m2", status: "inbox", budgetScope: "personal" });

    expect(canEditTransaction(ownPersonal, "m1")).toBe(true);
    expect(canEditTransaction(partnerPersonal, "m1")).toBe(false);
    expect(canEditTransaction(partnerTogether, "m1")).toBe(true);
    expect(canEditTransaction(partnerInbox, "m1")).toBe(false);
    expect(canEditTransaction(ownPersonal, null)).toBe(false);

    expect(canChangeBudgetScope(ownPersonal, "m1")).toBe(true);
    expect(canChangeBudgetScope(partnerTogether, "m1")).toBe(false);

    expect(canEditRecurringItem({ memberId: "m2", budgetScope: "personal" }, "m1")).toBe(false);
    expect(canEditRecurringItem({ memberId: "m2", budgetScope: "together" }, "m1")).toBe(true);
    expect(canEditRecurringItem({ memberId: "m1", budgetScope: "personal" }, null)).toBe(false);
  });
});
