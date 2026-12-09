import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  DemoBudgetRepository,
  SupabaseBudgetRepository,
} from "../repository";
import {
  MAX_STATEMENT_FILE_BYTES,
  buildStatementImportItems,
  chunkStatementImportItems,
  processPickedStatementAsset,
  uploadPdfForLineExtraction,
  validatePickedStatementMetadata,
  type StatementFileIo,
} from "../statementImport";
import { formatRecentTransactionTimestamp } from "../transactions";

function makeIo(overrides: Partial<StatementFileIo> = {}): StatementFileIo & {
  deletedUris: string[];
} {
  const deletedUris: string[] = [];
  return {
    deletedUris,
    getFileSize: async () => 128,
    readHeaderBytes: async () => new TextEncoder().encode("Date,"),
    readUtf8Text: async () => "Date,Description,Amount\n2026-12-01,Cafe,-5.50",
    deleteTempFile: async (uri) => {
      deletedUris.push(uri);
      return true;
    },
    ...overrides,
  };
}

describe("validatePickedStatementMetadata", () => {
  it("rejects spreadsheets, images, archives, empty files, and files over 10 MB", () => {
    expect(validatePickedStatementMetadata("bank.xlsx", 500)).toMatch(/CSV or PDF/i);
    expect(validatePickedStatementMetadata("receipt.png", 500)).toMatch(/Photos/i);
    expect(validatePickedStatementMetadata("archive.zip", 500)).toMatch(/Unsupported/i);
    expect(validatePickedStatementMetadata("empty.csv", 0)).toMatch(/empty/i);
    expect(
      validatePickedStatementMetadata("huge.pdf", MAX_STATEMENT_FILE_BYTES + 1),
    ).toMatch(/10 MB/i);
    expect(validatePickedStatementMetadata("statement.csv", 2048)).toBeNull();
    expect(validatePickedStatementMetadata("statement.pdf", 2048)).toBeNull();
  });
});

describe("processPickedStatementAsset — ephemeral deletion", () => {
  it("reads CSV on-device and deletes temporary cache file immediately", async () => {
    const io = makeIo();
    const extractPdf = vi.fn();
    const stages: string[] = [];
    const res = await processPickedStatementAsset(
      { uri: "file:///cache/tmp-1.csv", name: "bank.csv", size: 64 },
      io,
      extractPdf,
      (s) => stages.push(s),
    );
    expect(res.wasPdf).toBe(false);
    expect(res.tempFileRemoved).toBe(true);
    expect(res.rawText).toContain("Cafe");
    expect(extractPdf).not.toHaveBeenCalled();
    expect(io.deletedUris).toEqual(["file:///cache/tmp-1.csv"]);
    expect(stages).toEqual(["reading", "cleaning"]);
  });

  it("streams PDF to extractor and removes temp copy even when extraction fails", async () => {
    const io = makeIo({
      readHeaderBytes: async () => new TextEncoder().encode("%PDF-"),
    });
    const okExtract = vi.fn().mockResolvedValue({
      lines: ["01 Dec Cafe 5.50 DR"],
      pageCount: 2,
      totalPages: 2,
      truncatedPages: false,
    });
    const ok = await processPickedStatementAsset(
      { uri: "file:///cache/tmp-2.pdf", name: "secret-account-1234.pdf", size: 1024 },
      io,
      okExtract,
    );
    expect(ok.wasPdf).toBe(true);
    expect(ok.pageCount).toBe(2);
    expect(ok.tempFileRemoved).toBe(true);
    expect(io.deletedUris).toEqual(["file:///cache/tmp-2.pdf"]);

    const failExtract = vi.fn().mockRejectedValue(new Error("Scanned PDF"));
    await expect(
      processPickedStatementAsset(
        { uri: "file:///cache/tmp-3.pdf", name: "scan.pdf", size: 1024 },
        io,
        failExtract,
      ),
    ).rejects.toThrow("Scanned PDF");
    expect(io.deletedUris).toEqual([
      "file:///cache/tmp-2.pdf",
      "file:///cache/tmp-3.pdf",
    ]);
  });

  it("rejects mismatched PDF headers and binary non-PDF files while still deleting cache copy", async () => {
    const badPdfIo = makeIo({
      readHeaderBytes: async () => new TextEncoder().encode("<html>"),
    });
    await expect(
      processPickedStatementAsset(
        { uri: "file:///cache/bad.pdf", name: "fake.pdf", size: 100 },
        badPdfIo,
        vi.fn(),
      ),
    ).rejects.toThrow(/valid PDF/i);
    expect(badPdfIo.deletedUris).toEqual(["file:///cache/bad.pdf"]);

    const binIo = makeIo({
      readHeaderBytes: async () => new Uint8Array([0x50, 0x4b, 0x00, 0x04, 0x01]),
    });
    await expect(
      processPickedStatementAsset(
        { uri: "file:///cache/raw.dat", name: "raw.dat", size: 100 },
        binIo,
        vi.fn(),
      ),
    ).rejects.toThrow(/binary/i);
    expect(binIo.deletedUris).toEqual(["file:///cache/raw.dat"]);
  });
});

describe("uploadPdfForLineExtraction", () => {
  it("uploads with generic filename statement.pdf and surfaces typed HTTP errors cleanly", async () => {
    let seenFileName = "";
    const fetchOk = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const form = init?.body as FormData;
      const file = form.get("file") as File;
      seenFileName = file.name;
      return new Response(
        JSON.stringify({
          lines: ["01 Dec 2026 Cafe 5.00 DR"],
          pageCount: 1,
          totalPages: 1,
          truncatedPages: false,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    const blob = new Blob(["%PDF-1.7"], { type: "application/pdf" });
    const result = await uploadPdfForLineExtraction({
      functionUrl: "https://example.supabase.co/functions/v1/parse-bank-statement",
      anonKey: "anon-key",
      accessToken: "jwt-token",
      source: { kind: "web_blob", blob },
      fetchImpl: fetchOk,
    });
    expect(seenFileName).toBe("statement.pdf");
    expect(result.lines).toEqual(["01 Dec 2026 Cafe 5.00 DR"]);

    const makeErrorFetch = (status: number, body: unknown) =>
      vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

    await expect(
      uploadPdfForLineExtraction({
        functionUrl: "https://example.supabase.co/functions/v1/parse-bank-statement",
        anonKey: "a",
        accessToken: "t",
        source: { kind: "web_blob", blob },
        fetchImpl: makeErrorFetch(401, {}),
      }),
    ).rejects.toThrow(/session expired/i);

    await expect(
      uploadPdfForLineExtraction({
        functionUrl: "https://example.supabase.co/functions/v1/parse-bank-statement",
        anonKey: "a",
        accessToken: "t",
        source: { kind: "web_blob", blob },
        fetchImpl: makeErrorFetch(422, { error: "Password protected" }),
      }),
    ).rejects.toThrow("Password protected");
  });
});

describe("buildStatementImportItems & chunkStatementImportItems", () => {
  it("hashes dedupe keys as lowercase SHA-256 and keeps same-day rows together when batching", async () => {
    const items = await buildStatementImportItems(
      [
        {
          id: "stmt-0",
          txDate: "2026-12-01",
          description: "Corner Coffee",
          merchantRaw: "CORNER COFFEE",
          amountCents: 500,
          cardLabel: null,
          occurrenceIndex: 1,
        },
        {
          id: "stmt-1",
          txDate: "2026-12-02",
          description: "Bakery",
          merchantRaw: "BAKERY",
          amountCents: 900,
          cardLabel: null,
          occurrenceIndex: 1,
        },
        {
          id: "stmt-2",
          txDate: "2026-12-02",
          description: "Bakery",
          merchantRaw: "BAKERY",
          amountCents: 900,
          cardLabel: null,
          occurrenceIndex: 2,
        },
      ],
      "00000000-0000-4000-8000-000000000011",
      "Everyday",
    );

    expect(items[0]?.ingestDedupeKey).toMatch(/^[0-9a-f]{64}$/);
    expect(items[0]?.cardLabel).toBe("Everyday");
    expect(items[1]?.ingestDedupeKey).not.toBe(items[2]?.ingestDedupeKey);

    const batches = chunkStatementImportItems(items, 2);
    expect(batches).toHaveLength(2);
    expect(batches[0]).toHaveLength(1);
    expect(batches[1]).toHaveLength(2);
  });

  it("hashes more than 32 rows across bounded parallel batches while preserving exact index order (PA14)", async () => {
    const skipped = Array.from({ length: 5 }, (_, i) => ({
      id: `skip-${i}`,
      txDate: "2026-12-01",
      description: `Skipped ${i}`,
      merchantRaw: `SKIPPED ${i}`,
      amountCents: 100 + i,
      cardLabel: null,
      occurrenceIndex: 1,
    }));
    const selected = Array.from({ length: 75 }, (_, i) => ({
      id: `row-${i}`,
      txDate: "2026-12-02",
      description: `Charge ${i}`,
      merchantRaw: `CHARGE ${i}`,
      amountCents: 200 + i,
      cardLabel: null,
      occurrenceIndex: 1,
    }));

    const out = await buildStatementImportItems(
      selected,
      "00000000-0000-4000-8000-000000000011",
      null,
      skipped,
    );
    expect(out).toHaveLength(80);
    expect(out.slice(0, 5).map((item) => [item.description, item.skipInsert])).toEqual(
      skipped.map((s) => [s.description, true]),
    );
    expect(out.slice(5).map((item) => [item.description, item.skipInsert])).toEqual(
      selected.map((r) => [r.description, undefined]),
    );
    expect(new Set(out.map((item) => item.ingestDedupeKey)).size).toBe(80);
  });
});

describe("repository.importBankStatement & date-only rendering", () => {
  it("deduplicates re-imports while preserving a genuine second same-day purchase in Demo mode", async () => {
    const repo = new DemoBudgetRepository();
    const household = (await repo.getHousehold())!;
    const members = await repo.listMembers();
    const member = members[0]!;

    const firstBatch = await buildStatementImportItems(
      [
        {
          id: "s0",
          txDate: "2026-10-12",
          description: "Station Espresso",
          merchantRaw: "STATION ESPRESSO",
          amountCents: 480,
          cardLabel: "Visa",
          occurrenceIndex: 1,
        },
      ],
      member.id,
    );
    const r1 = await repo.importBankStatement({
      householdId: household.id,
      memberId: member.id,
      items: firstBatch,
    });
    expect(r1.insertedCount).toBe(1);
    expect(r1.duplicateCount).toBe(0);
    expect(r1.transactions[0]?.source).toBe("bank_statement");
    expect(r1.transactions[0]?.status).toBe("inbox");
    expect(r1.transactions[0]?.txDate).toBe("2026-10-12");

    // Must never display "11:00" in Australia/Sydney AEDT for date-only statement timestamps.
    expect(
      formatRecentTransactionTimestamp(r1.transactions[0]!, "2026-12-09", {
        timeZone: "Australia/Sydney",
      }),
    ).toBe("Oct 12");

    // Re-importing with a second identical coffee skips #1 and inserts #2.
    const secondBatch = await buildStatementImportItems(
      [
        {
          id: "s0",
          txDate: "2026-10-12",
          description: "Station Espresso",
          merchantRaw: "STATION ESPRESSO",
          amountCents: 480,
          cardLabel: "Visa",
          occurrenceIndex: 1,
        },
        {
          id: "s1",
          txDate: "2026-10-12",
          description: "Station Espresso",
          merchantRaw: "STATION ESPRESSO",
          amountCents: 480,
          cardLabel: "Visa",
          occurrenceIndex: 2,
        },
      ],
      member.id,
    );
    const r2 = await repo.importBankStatement({
      householdId: household.id,
      memberId: member.id,
      items: secondBatch,
    });
    expect(r2.insertedCount).toBe(1);
    expect(r2.duplicateCount).toBe(1);
  });

  it("invokes import_bank_statement_txs RPC with snake_case payload in Supabase mode", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: {
        insertedCount: 1,
        duplicateCount: 0,
        transactions: [
          {
            id: "00000000-0000-4000-8000-000000009999",
            household_id: "00000000-0000-4000-8000-000000000001",
            member_id: "00000000-0000-4000-8000-000000000011",
            source: "bank_statement",
            status: "inbox",
            budget_scope: "personal",
            tx_date: "2026-11-08",
            occurred_at: "2026-11-08T00:00:00Z",
            merchant_raw: "METRO RAIL",
            description: "Metro Rail",
            category_type: null,
            amount_cents: 420,
            card_label: "Everyday",
            version: 1,
            created_at: "2026-12-09T00:00:00Z",
            updated_at: "2026-12-09T00:00:00Z",
          },
        ],
      },
      error: null,
    });
    const repo = new SupabaseBudgetRepository(
      { rpc } as unknown as SupabaseClient,
      "00000000-0000-4000-8000-000000000001",
    );
    const items = await buildStatementImportItems(
      [
        {
          id: "s0",
          txDate: "2026-11-08",
          description: "Metro Rail",
          merchantRaw: "METRO RAIL",
          amountCents: 420,
          cardLabel: null,
          occurrenceIndex: 1,
        },
      ],
      "00000000-0000-4000-8000-000000000011",
      "Everyday",
    );
    const res = await repo.importBankStatement({
      householdId: "00000000-0000-4000-8000-000000000001",
      memberId: "00000000-0000-4000-8000-000000000011",
      items,
    });
    expect(rpc).toHaveBeenCalledWith("import_bank_statement_txs", {
      p_household_id: "00000000-0000-4000-8000-000000000001",
      p_items: [
        {
          tx_date: "2026-11-08",
          description: "Metro Rail",
          merchant_raw: "METRO RAIL",
          amount_cents: 420,
          card_label: "Everyday",
          ingest_dedupe_key: items[0]?.ingestDedupeKey,
        },
      ],
    });
    expect(res.insertedCount).toBe(1);
    expect(res.transactions[0]?.source).toBe("bank_statement");
  });
});
