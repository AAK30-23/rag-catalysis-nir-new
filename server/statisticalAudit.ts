export interface Interval {
  estimate: number | null;
  lower_95: number | null;
  upper_95: number | null;
  n: number;
}

function quantile(sorted: number[], probability: number): number {
  if (!sorted.length) return Number.NaN;
  const position = (sorted.length - 1) * probability;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) return sorted[lower];
  const weight = position - lower;
  return sorted[lower] * (1 - weight) + sorted[upper] * weight;
}

function makeRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

export function bootstrapMean(
  values: Array<number | null | undefined>,
  options: { replicates?: number; seed?: number; confidence?: number } = {},
): Interval {
  const clean = values.filter((value): value is number =>
    typeof value === "number" && Number.isFinite(value)
  );
  if (!clean.length) return { estimate: null, lower_95: null, upper_95: null, n: 0 };
  const replicates = options.replicates ?? 10_000;
  const confidence = options.confidence ?? 0.95;
  const alpha = (1 - confidence) / 2;
  const random = makeRandom(options.seed ?? 20261209);
  const estimate = clean.reduce((sum, value) => sum + value, 0) / clean.length;
  const samples = new Array<number>(replicates);
  for (let r = 0; r < replicates; r++) {
    let sum = 0;
    for (let i = 0; i < clean.length; i++) sum += clean[Math.floor(random() * clean.length)];
    samples[r] = sum / clean.length;
  }
  samples.sort((a, b) => a - b);
  return {
    estimate,
    lower_95: quantile(samples, alpha),
    upper_95: quantile(samples, 1 - alpha),
    n: clean.length,
  };
}

export function bootstrapPairedDifference(
  left: Array<number | null | undefined>,
  right: Array<number | null | undefined>,
  options: { replicates?: number; seed?: number; confidence?: number } = {},
): Interval {
  if (left.length !== right.length) throw new Error("Paired bootstrap arrays must have the same length.");
  const differences: number[] = [];
  for (let i = 0; i < left.length; i++) {
    const a = left[i];
    const b = right[i];
    if (typeof a === "number" && Number.isFinite(a) &&
        typeof b === "number" && Number.isFinite(b)) differences.push(a - b);
  }
  return bootstrapMean(differences, options);
}

export function bootstrapPooledRate(
  perCase: Array<{ matched: number; total: number }>,
  options: { replicates?: number; seed?: number; confidence?: number } = {},
): Interval {
  const clean = perCase.filter((item) =>
    Number.isFinite(item.matched) && Number.isFinite(item.total) &&
    item.matched >= 0 && item.total > 0 && item.matched <= item.total
  );
  if (!clean.length) return { estimate: null, lower_95: null, upper_95: null, n: 0 };
  const replicates = options.replicates ?? 10_000;
  const confidence = options.confidence ?? 0.95;
  const alpha = (1 - confidence) / 2;
  const random = makeRandom(options.seed ?? 20261209);
  const matched = clean.reduce((sum, item) => sum + item.matched, 0);
  const total = clean.reduce((sum, item) => sum + item.total, 0);
  const samples = new Array<number>(replicates);
  for (let r = 0; r < replicates; r++) {
    let sampledMatched = 0;
    let sampledTotal = 0;
    for (let i = 0; i < clean.length; i++) {
      const item = clean[Math.floor(random() * clean.length)];
      sampledMatched += item.matched;
      sampledTotal += item.total;
    }
    samples[r] = sampledTotal ? sampledMatched / sampledTotal : 0;
  }
  samples.sort((a, b) => a - b);
  return {
    estimate: total ? matched / total : null,
    lower_95: quantile(samples, alpha),
    upper_95: quantile(samples, 1 - alpha),
    n: clean.length,
  };
}
