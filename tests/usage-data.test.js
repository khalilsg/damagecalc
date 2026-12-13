/**
 * tests/usage-data.test.js
 * The CLI's usage-file loader, against the files in the repo.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { usageFiles, pickUsageId, loadUsage } from '../cli/lib/usageData.js';

describe('usage files', () => {
  const files = usageFiles();

  it('finds the bundled Smogon files and the tournament file', () => {
    assert.ok(files.has('gen9championsvgc2026regmc'));
    assert.ok([...files.keys()].some(k => k.startsWith('limitless')));
  });
  it('resolves --format the same way as the legality tool', () => {
    assert.equal(pickUsageId('regmc', files), 'gen9championsvgc2026regmc');
    assert.equal(pickUsageId('regmd', files), 'limitlessvgc2026regmd');
    assert.throws(() => pickUsageId('zzz', files), /No usage data/);
  });
  it('keeps teammates out of the files the site downloads', () => {
    // Teammates would make each download about 50% larger; they live in data/chaos-extra/.
    for (const [id, file] of files) {
      if (id.startsWith('limitless')) continue;
      const { data } = JSON.parse(fs.readFileSync(file, 'utf8'));
      assert.ok(!Object.values(data).some(e => e.Teammates), `${id} has Teammates`);
    }
  });
  it('merges teammates in for the CLI', () => {
    const u = loadUsage('gen9championsvgc2026regmc', files);
    assert.equal(u.hasTeammates, true);
    assert.equal(u.source.kind, 'smogon');
    assert.ok(Object.keys(u.chaos.data.Sneasler.Teammates).length <= 10);
    assert.ok(u.chaos.data.Sneasler.count > 0);
  });
});
