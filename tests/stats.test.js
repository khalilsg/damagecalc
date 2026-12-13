/**
 * tests/stats.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ranks, pearson, spearman, partialSpearman, rng, clusterBootstrap } from '../src/stats.js';

describe('stats', () => {
  it('ranks with ties averaged', () => {
    assert.deepEqual(ranks([10, 20, 20, 5]), [2, 3.5, 3.5, 1]);
  });
  it('pearson and spearman', () => {
    assert.ok(Math.abs(pearson([1, 2, 3, 4], [2, 4, 6, 8]) - 1) < 1e-12);
    assert.ok(Math.abs(spearman([1, 2, 3, 4], [1, 4, 9, 16]) - 1) < 1e-12);
    assert.ok(Math.abs(spearman([1, 2, 3, 4], [4, 3, 2, 1]) + 1) < 1e-12);
    assert.ok(Number.isNaN(spearman([1, 1, 1], [1, 2, 3])));
  });
  it('partial spearman removes a shared driver', () => {
    // x and y both follow z and nothing else: once z is removed, nothing is left.
    const z = Array.from({ length: 50 }, (_, i) => i);
    const r = rng(3);
    const x = z.map(v => v + r() * 6);
    const y = z.map(v => v + r() * 6);
    assert.ok(spearman(x, y) > 0.9);
    assert.ok(Math.abs(partialSpearman(x, y, z)) < 0.5);
  });
  it('repeats with the same seed', () => {
    const a = rng(5), b = rng(5);
    assert.equal(a(), b());
  });
  it('bootstraps an interval that contains the full-sample value', () => {
    const rows = Array.from({ length: 200 }, (_, i) => ({ g: `e${i % 20}`, x: i, y: i + (i % 7) }));
    const stat = rs => spearman(rs.map(r => r.x), rs.map(r => r.y));
    const ci = clusterBootstrap(rows, stat, r => r.g, { reps: 200 });
    const full = stat(rows);
    assert.ok(ci.low <= full && full <= ci.high);
    assert.equal(ci.reps, 200);
  });
});
