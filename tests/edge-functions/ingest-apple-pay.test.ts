import { describe, expect, it } from "vitest";
import {
  createIngestHandler,
  type IngestMemberRecord,
  type IngestRepository,
  type IngestTxParams,
} from "../../supabase/functions/_shared/ingest-handler";
import { sha256Hex } from "../../supabase/functions/_shared/crypto";

function makeFakeRepo(members: IngestMemberRecord[]) {
  const byHash = new Map(members.map((m) => [m.ingestTokenHash, m]));
  const stored = new Map<string, { id: string; params: IngestTxParams }>();
  let seq = 1;
  let outboxWrites = 0;

  const repo: IngestRepository = {
    async findMemberByTokenHash(tokenHash) {
      return byHash.get(tokenHash) ?? null;
    },
    async ingestApplePayTx(params) {
      const existing = stored.get(params.ingestDedupeKey);
      if (existing) {
        return {
          deduplicated: true,
          transaction: {
            id: existing.id,
            status: "inbox",
            tx_date: existing.params.txDate,
            description: existing.params.description,
            amount_cents: existing.params.amountCents,
            member_id: existing.params.memberId,
          },
        };
      }
      const id = `00000000-0000-4000-8000-${String(seq++).padStart(12, "0")}`;
      stored.set(params.ingestDedupeKey, { id, params });
      return {
        deduplicated: false,
        transaction: {
          id,
          status: "inbox",
          tx_date: params.txDate,
          description: params.description,
          amount_cents: params.amountCents,
          member_id: params.memberId,
        },
      };
    },
  };

  return {
    repo,
    getRowCount: () => stored.size,
    getOutboxWrites: () => outboxWrites,
  };
}

describe("ingest-apple-pay Edge Function handler", () => {
  const validToken = "super-secret-member-token-andy-2026";
  const inactiveToken = "revoked-member-token";

  async function setup() {
    const activeHash = await sha256Hex(validToken);
    const inactiveHash = await sha256Hex(inactiveToken);
    const fake = makeFakeRepo([
      {
        id: "00000000-0000-4000-8000-000000000010",
        householdId: "00000000-0000-4000-8000-000000000001",
        isActive: true,
        ingestTokenHash: activeHash,
      },
      {
        id: "00000000-0000-4000-8000-000000000011",
        householdId: "00000000-0000-4000-8000-000000000001",
        isActive: false,
        ingestTokenHash: inactiveHash,
      },
    ]);
    const handler = createIngestHandler({
      repo: fake.repo,
      now: () => new Date("2026-12-08T00:30:00+11:00"),
    });
    return { handler, fake };
  }

  it("AC-001: ingests valid Apple Pay Shortcut payload as inbox without writing to outbox", async () => {
    const { handler, fake } = await setup();
    const req = new Request("https://example.supabase.co/functions/v1/ingest-apple-pay", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Ingest-Token": validToken,
      },
      body: JSON.stringify({
        merchant: "  Cafe Luna  ",
        amount: "A$14.50",
        card_label: "Everyday Visa",
        occurred_at: "2026-12-08T00:30:00+11:00",
      }),
    });

    const res = await handler(req);
    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      deduplicated: boolean;
      transaction: {
        id: string;
        status: string;
        tx_date: string;
        description: string;
        amount_cents: number;
      };
    };
    expect(body.deduplicated).toBe(false);
    expect(body.transaction.status).toBe("inbox");
    expect(body.transaction.amount_cents).toBe(1450);
    expect(body.transaction.description).toBe("Cafe Luna");
    // Preserves caller's local calendar date (+11:00) instead of shifting to UTC Dec 7.
    expect(body.transaction.tx_date).toBe("2026-12-08");
    expect(fake.getRowCount()).toBe(1);
    expect(fake.getOutboxWrites()).toBe(0);
  });

  it("AC-002: deduplicates identical retry payloads and returns 200 with same transaction ID", async () => {
    const { handler, fake } = await setup();
    const makeReq = (merchant: string, occurredAt: string) =>
      new Request("https://example.supabase.co/functions/v1/ingest-apple-pay", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Ingest-Token": validToken,
        },
        body: JSON.stringify({
          merchant,
          amount: "$14.50",
          card_label: "Everyday Visa",
          occurred_at: occurredAt,
        }),
      });

    const first = await handler(makeReq("Cafe Luna", "2026-12-08T09:15:30+11:00"));
    const second = await handler(makeReq("CAFE  LUNA", "2026-12-07T22:15:30.400Z"));

    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    const body1 = (await first.json()) as { transaction: { id: string } };
    const body2 = (await second.json()) as {
      deduplicated: boolean;
      transaction: { id: string };
    };
    expect(body2.deduplicated).toBe(true);
    expect(body2.transaction.id).toBe(body1.transaction.id);
    expect(fake.getRowCount()).toBe(1);
  });

  it("AC-003: rejects missing, wrong, or inactive tokens with generic 401 and writes zero rows", async () => {
    const { handler, fake } = await setup();
    for (const token of [null, "", "wrong-token", inactiveToken]) {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (token !== null) headers["X-Ingest-Token"] = token;

      const res = await handler(
        new Request("https://example.supabase.co/functions/v1/ingest-apple-pay", {
          method: "POST",
          headers,
          body: JSON.stringify({ merchant: "Coles", amount: "$5.00" }),
        }),
      );
      expect(res.status).toBe(401);
    }
    expect(fake.getRowCount()).toBe(0);
  });

  it("rejects non-POST methods (405), invalid JSON (400), and invalid amounts (400)", async () => {
    const { handler } = await setup();

    const getRes = await handler(
      new Request("https://example.supabase.co/functions/v1/ingest-apple-pay", {
        method: "GET",
      }),
    );
    expect(getRes.status).toBe(405);

    const badJson = await handler(
      new Request("https://example.supabase.co/functions/v1/ingest-apple-pay", {
        method: "POST",
        headers: { "X-Ingest-Token": validToken },
        body: "{bad",
      }),
    );
    expect(badJson.status).toBe(400);

    const negAmount = await handler(
      new Request("https://example.supabase.co/functions/v1/ingest-apple-pay", {
        method: "POST",
        headers: { "X-Ingest-Token": validToken },
        body: JSON.stringify({ merchant: "Coles", amount: "-$12.00" }),
      }),
    );
    expect(negAmount.status).toBe(400);
  });

  it("rejects oversized bodies with 413", async () => {
    const { handler } = await setup();
    const res = await handler(
      new Request("https://example.supabase.co/functions/v1/ingest-apple-pay", {
        method: "POST",
        headers: { "X-Ingest-Token": validToken },
        body: "x".repeat(20_000),
      }),
    );
    expect(res.status).toBe(413);
  });

  it("supports minimal 2-field payload without occurred_at using Australia/Sydney local date, name fallback, and card alias", async () => {
    const activeHash = await sha256Hex(validToken);
    const fake = makeFakeRepo([
      {
        id: "00000000-0000-4000-8000-000000000010",
        householdId: "00000000-0000-4000-8000-000000000001",
        isActive: true,
        ingestTokenHash: activeHash,
      },
    ]);
    // 2026-12-08T22:45:00Z is 2026-12-09 09:45 AEDT (before 11 AM Sydney time).
    const handler = createIngestHandler({
      repo: fake.repo,
      now: () => new Date("2026-12-08T22:45:00Z"),
    });

    const res = await handler(
      new Request("https://example.supabase.co/functions/v1/ingest-apple-pay", {
        method: "POST",
        headers: { "X-Ingest-Token": validToken },
        body: JSON.stringify({
          merchant: "",
          name: "Woolworths Metro",
          amount: "$18.40",
          card: "Everyday Visa",
        }),
      }),
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      transaction: { tx_date: string; description: string; amount_cents: number };
    };
    expect(body.transaction.tx_date).toBe("2026-12-09");
    expect(body.transaction.description).toBe("Woolworths Metro");
    expect(body.transaction.amount_cents).toBe(1840);
    expect(res.headers.get("Cache-Control")).toBe("no-store, private");
  });

  it("rejects client_event_id longer than 128 chars with HTTP 400 and no-store cache headers", async () => {
    const { handler, fake } = await setup();
    const tooLong = await handler(
      new Request("https://example.supabase.co/functions/v1/ingest-apple-pay", {
        method: "POST",
        headers: { "X-Ingest-Token": validToken },
        body: JSON.stringify({
          merchant: "Cafe Luna",
          amount: "$6.00",
          client_event_id: "e".repeat(129),
        }),
      }),
    );
    expect(tooLong.status).toBe(400);
    expect(tooLong.headers.get("Cache-Control")).toBe("no-store, private");
    expect(fake.getRowCount()).toBe(0);

    const exact = await handler(
      new Request("https://example.supabase.co/functions/v1/ingest-apple-pay", {
        method: "POST",
        headers: { "X-Ingest-Token": validToken },
        body: JSON.stringify({
          merchant: "Cafe Luna",
          amount: "$6.00",
          client_event_id: "e".repeat(128),
        }),
      }),
    );
    expect(exact.status).toBe(201);
  });

  it("rejects calendar rollover dates and out-of-range years on occurred_at with HTTP 400", async () => {
    const { handler, fake } = await setup();
    for (const badTs of [
      "2026-02-30T10:00:00Z",
      "2026-02-29",
      "2026-04-31T08:00:00+10:00",
      "1969-12-31T23:59:59Z",
      "2101-01-01T00:00:00Z",
    ]) {
      const res = await handler(
        new Request("https://example.supabase.co/functions/v1/ingest-apple-pay", {
          method: "POST",
          headers: { "X-Ingest-Token": validToken },
          body: JSON.stringify({
            merchant: "Cafe Luna",
            amount: "$6.00",
            occurred_at: badTs,
          }),
        }),
      );
      expect(res.status, `expected 400 for occurred_at=${badTs}`).toBe(400);
    }
    expect(fake.getRowCount()).toBe(0);
  });

  it("accepts leading-dot amounts for parity with shared money parser", async () => {
    const { handler } = await setup();
    const res = await handler(
      new Request("https://example.supabase.co/functions/v1/ingest-apple-pay", {
        method: "POST",
        headers: { "X-Ingest-Token": validToken },
        body: JSON.stringify({
          merchant: "Parking Meter",
          amount: ".50",
        }),
      }),
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as { transaction: { amount_cents: number } };
    expect(body.transaction.amount_cents).toBe(50);
  });

  it("preserves original local tap date and deduplicates delayed offline WAL replays by client_event_id", async () => {
    const activeHash = await sha256Hex(validToken);
    const fake = makeFakeRepo([
      {
        id: "00000000-0000-4000-8000-000000000010",
        householdId: "00000000-0000-4000-8000-000000000001",
        isActive: true,
        ingestTokenHash: activeHash,
      },
    ]);
    // Flush happens 2 days after the offline tap occurred.
    const handler = createIngestHandler({
      repo: fake.repo,
      now: () => new Date("2026-12-17T10:00:00+11:00"),
    });

    const makeReplay = () =>
      new Request("https://example.supabase.co/functions/v1/ingest-apple-pay", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Ingest-Token": validToken,
        },
        body: JSON.stringify({
          merchant: "Woolworths Basement",
          amount: "$42.10",
          occurred_at: "2026-12-15T23:45:00+11:00",
          timezone: "Australia/Sydney",
          client_event_id: "tap-550e8400-e29b-41d4-a716-446655440000",
        }),
      });

    const first = await handler(makeReplay());
    expect(first.status).toBe(201);
    const body1 = (await first.json()) as {
      deduplicated: boolean;
      transaction: { id: string; tx_date: string; status: string; amount_cents: number };
    };
    expect(body1.deduplicated).toBe(false);
    expect(body1.transaction.status).toBe("inbox");
    expect(body1.transaction.tx_date).toBe("2026-12-15");
    expect(body1.transaction.amount_cents).toBe(4210);

    // Concurrent retry with the same client_event_id deduplicates cleanly.
    const second = await handler(makeReplay());
    expect(second.status).toBe(200);
    const body2 = (await second.json()) as {
      deduplicated: boolean;
      transaction: { id: string };
    };
    expect(body2.deduplicated).toBe(true);
    expect(body2.transaction.id).toBe(body1.transaction.id);
    expect(fake.getRowCount()).toBe(1);
  });
});
