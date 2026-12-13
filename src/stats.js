/**
 * src/stats.js
 * Small, dependency-free statistics for checking scores against results.
 */

/** Ranks (1-based), ties get the average rank. */
export function ranks(xs) {
  const idx = xs.map((x, i) => [x, i]).sort((a, b) => a[0] - b[0]);
  const out = new Array(xs.length);
  for (let i = 0; i < idx.length;) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++;
    const r = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) out[idx[k][1]] = r;
    i = j + 1;
  }
  return out;
}

export function pearson(xs, ys) {
  const n = xs.length;
  if (n < 3) return NaN;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx, dy = ys[i] - my;
    sxy += dx * dy; sxx += dx * dx; syy += dy * dy;
  }
  return sxx && syy ? sxy / Math.sqrt(sxx * syy) : NaN;
}

/** Spearman rank correlation. */
export function spearman(xs, ys) {
  return pearson(ranks(xs), ranks(ys));
}

/** Residuals of ys after a least-squares line on xs. */
function residuals(ys, xs) {
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0;
  for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; }
  const b = sxx ? sxy / sxx : 0;
  return ys.map((y, i) => y - my - b * (xs[i] - mx));
}

/** Spearman correlation of x and y with z's (rank) effect removed from both. */
export function partialSpearman(xs, ys, zs) {
  const rx = ranks(xs), ry = ranks(ys), rz = ranks(zs);
  return pearson(residuals(rx, rz), residuals(ry, rz));
}

/** A seeded random number generator (mulberry32), so results repeat. */
export function rng(seed = 1) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 95% interval of a statistic by resampling whole clusters (events), since
 * teams in one event share a field and aren't independent.
 * @param {object[]} rows      items with a cluster key
 * @param {(rows) => number} stat
 * @param {(row) => string} clusterOf
 */
export function clusterBootstrap(rows, stat, clusterOf, { reps = 1000, seed = 7 } = {}) {
  const groups = new Map();
  for (const r of rows) { const k = clusterOf(r); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
  const keys = [...groups.keys()];
  const rand = rng(seed);
  const vals = [];
  for (let b = 0; b < reps; b++) {
    const sample = [];
    for (let i = 0; i < keys.length; i++) sample.push(...groups.get(keys[Math.floor(rand() * keys.length)]));
    const v = stat(sample);
    if (Number.isFinite(v)) vals.push(v);
  }
  vals.sort((a, b) => a - b);
  const q = p => vals[Math.min(vals.length - 1, Math.max(0, Math.round(p * (vals.length - 1))))];
  return { low: q(0.025), high: q(0.975), reps: vals.length };
}
