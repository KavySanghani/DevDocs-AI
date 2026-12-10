export function sourceMetrics(ranked: (string | undefined)[], expected: readonly string[], topK: number) {
  if (!expected.length) return null;
  const relevant = new Set(expected);
  const found = new Set<string>();
  let reciprocalRank = 0;
  for (const [index, source] of ranked.slice(0, topK).entries()) {
    if (source && relevant.has(source)) {
      found.add(source);
      if (!reciprocalRank) reciprocalRank = 1 / (index + 1);
    }
  }
  return { recall: found.size / relevant.size, precision: found.size / topK, reciprocalRank };
}

export function average(values: number[]) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

export function latencySummary(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const nearestRank = (percentile: number) => sorted[Math.ceil(sorted.length * percentile) - 1] ?? null;
  return { samples: sorted.length, p50: nearestRank(0.5), p95: sorted.length >= 20 ? nearestRank(0.95) : null };
}
