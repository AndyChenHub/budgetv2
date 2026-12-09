export interface DonutSliceInput {
  key: string;
  label: string;
  valueCents: number;
  color: string;
}

export interface DonutArcSegment {
  id: string;
  sliceKey: string;
  color: string;
  startDeg: number;
  sweepDeg: number; // strictly > 0 and <= 180
}

export interface DonutLayout {
  totalCents: number;
  singleFullColor: string | null;
  arcs: DonutArcSegment[];
}

/**
 * Pure geometry generator for a circular multi-segment donut chart rendered
 * via half-plane rotated ring masks (each sub-arc strictly <= 180deg).
 */
export function buildDonutLayout(
  rawSlices: ReadonlyArray<DonutSliceInput>,
  options: { gapDeg?: number } = {},
): DonutLayout {
  const positive = rawSlices.filter(
    (s) => Number.isFinite(s.valueCents) && s.valueCents > 0,
  );
  const totalCents = positive.reduce((sum, s) => sum + s.valueCents, 0);

  if (totalCents <= 0 || positive.length === 0) {
    return { totalCents: 0, singleFullColor: null, arcs: [] };
  }

  if (positive.length === 1) {
    return {
      totalCents,
      singleFullColor: positive[0]!.color,
      arcs: [],
    };
  }

  const gapDeg = options.gapDeg ?? 2;
  const arcs: DonutArcSegment[] = [];
  let cursor = 0;

  for (let i = 0; i < positive.length; i += 1) {
    const slice = positive[i]!;
    const rawSweep = (slice.valueCents / totalCents) * 360;
    const effectiveGap = rawSweep > gapDeg * 2.5 ? gapDeg : 0;
    const start = cursor + effectiveGap / 2;
    const sweep = Math.max(0.8, rawSweep - effectiveGap);
    cursor += rawSweep;

    if (sweep <= 180) {
      arcs.push({
        id: `${slice.key}-0`,
        sliceKey: slice.key,
        color: slice.color,
        startDeg: start,
        sweepDeg: sweep,
      });
    } else {
      // Split >180deg slice into two <=180deg halves with 0.6deg overlap to prevent seam cracks.
      const firstHalf = 180;
      const secondHalf = Math.min(180, sweep - firstHalf + 0.6);
      arcs.push({
        id: `${slice.key}-0`,
        sliceKey: slice.key,
        color: slice.color,
        startDeg: start,
        sweepDeg: firstHalf,
      });
      arcs.push({
        id: `${slice.key}-1`,
        sliceKey: slice.key,
        color: slice.color,
        startDeg: start + firstHalf - 0.6,
        sweepDeg: secondHalf,
      });
    }
  }

  return { totalCents, singleFullColor: null, arcs };
}

/**
 * Resolves a clockwise degree angle starting from 12 o'clock (`0 <= deg < 360`)
 * back to the corresponding positive donut slice key (matching `buildDonutLayout`
 * orientation and smoothly spanning inter-slice hairline gaps).
 */
export function findDonutSliceAtAngle(
  rawSlices: ReadonlyArray<DonutSliceInput>,
  angleDeg: number,
): DonutSliceInput | null {
  const positive = rawSlices.filter(
    (s) => Number.isFinite(s.valueCents) && s.valueCents > 0,
  );
  if (positive.length === 0 || !Number.isFinite(angleDeg)) return null;
  const totalCents = positive.reduce((sum, s) => sum + s.valueCents, 0);
  if (totalCents <= 0) return null;
  const normalized = ((angleDeg % 360) + 360) % 360;
  let cursor = 0;
  for (let i = 0; i < positive.length; i += 1) {
    const slice = positive[i]!;
    const sweep = (slice.valueCents / totalCents) * 360;
    cursor += sweep;
    if (normalized < cursor || i === positive.length - 1) {
      return slice;
    }
  }
  return positive[positive.length - 1] ?? null;
}
