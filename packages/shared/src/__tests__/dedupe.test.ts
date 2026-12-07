import { describe, expect, it } from "vitest";
import {
  buildIngestDedupeInput,
  normalizeMerchant,
  truncateIsoToSeconds,
} from "../dedupe";

describe("normalizeMerchant", () => {
  it("lowercases and collapses consecutive whitespace", () => {
    expect(normalizeMerchant("  WOOLWORTHS   1234  SYDNEY ")).toBe(
      "woolworths 1234 sydney",
    );
  });
});

describe("truncateIsoToSeconds", () => {
  it("normalizes timezone offsets and strips milliseconds", () => {
    expect(truncateIsoToSeconds("2026-12-08T00:14:08.987+11:00")).toBe(
      "2026-12-07T13:14:08Z",
    );
    expect(truncateIsoToSeconds("2026-12-07T13:14:08Z")).toBe(
      "2026-12-07T13:14:08Z",
    );
  });

  it("throws on invalid timestamp strings", () => {
    expect(() => truncateIsoToSeconds("not-a-date")).toThrow();
  });
});

describe("buildIngestDedupeInput", () => {
  const base = {
    memberId: "00000000-0000-4000-8000-000000000010",
    cardLabel: "Everyday Visa",
    amountCents: 1450,
    merchant: "Cafe Luna",
    occurredAt: "2026-12-08T09:15:30.250+11:00",
  };

  it("produces identical canonical string for equivalent payloads", () => {
    const a = buildIngestDedupeInput(base);
    const b = buildIngestDedupeInput({
      ...base,
      cardLabel: "  everyday   visa ",
      merchant: "CAFE LUNA",
      occurredAt: "2026-12-07T22:15:30.000Z",
    });
    expect(a).toBe(b);
  });

  it("prefers explicit clientEventId when provided", () => {
    const a = buildIngestDedupeInput({ ...base, clientEventId: "evt-123" });
    const b = buildIngestDedupeInput({
      ...base,
      amountCents: 9999,
      clientEventId: "evt-123",
    });
    expect(a).toBe(b);
  });

  it("separates distinct taps occurring in different seconds or members", () => {
    const a = buildIngestDedupeInput(base);
    const nextSec = buildIngestDedupeInput({
      ...base,
      occurredAt: "2026-12-08T09:15:31+11:00",
    });
    const otherMember = buildIngestDedupeInput({
      ...base,
      memberId: "00000000-0000-4000-8000-000000000011",
    });
    expect(a).not.toBe(nextSec);
    expect(a).not.toBe(otherMember);
  });
});
