/**
 * tests/site-usage.test.js
 *
 * The usage files the site serves (public/data/chaos/): every format the
 * pages list has one, both kinds (Smogon, tournament) are trimmed alike, and
 * K Calc takes an opponent's common moves from the chosen format's file.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { KNOWN_FORMATS, SMOGON_FORMATS } from '../src/leadSelector/chaos.js';
import { trimEntry, TOP_MOVES } from '../src/usageTrim.js';
import { runAnalysis } from '../src/calcEngine.js';
import { parseSets } from '../src/parser.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHAOS_DIR = path.join(ROOT, 'public', 'data', 'chaos');
const read = prefix => JSON.parse(fs.readFileSync(path.join(CHAOS_DIR, `${prefix}.json`), 'utf8'));
const TOURNAMENT = KNOWN_FORMATS.find(f => f.source === 'limitless');

describe('formats the site lists', () => {
  it('each has a file in public/data/chaos/', () => {
    for (const { prefix } of KNOWN_FORMATS) assert.ok(fs.existsSync(path.join(CHAOS_DIR, `${prefix}.json`)), prefix);
  });
  it('lists the tournament file, and borrows spreads only from Smogon files', () => {
    assert.ok(TOURNAMENT, 'no tournament format in KNOWN_FORMATS');
    assert.equal(read(TOURNAMENT.prefix).info.source, 'limitless');
    assert.ok(!SMOGON_FORMATS.includes(TOURNAMENT));
    assert.equal(SMOGON_FORMATS.length, KNOWN_FORMATS.length - 1);
  });
  it('serves every file trimmed the same way: no teammates or CLI-only fields', () => {
    for (const { prefix } of KNOWN_FORMATS) {
      for (const [name, e] of Object.entries(read(prefix).data)) {
        assert.deepEqual(Object.keys(e), ['usage', 'count', 'Moves', 'Spreads', 'Items', 'Abilities'], `${prefix} ${name}`);
        assert.ok(Object.keys(e.Moves).length <= TOP_MOVES, `${prefix} ${name} moves`);
      }
    }
  });
});

describe('trimEntry', () => {
  it('keeps the top moves, spreads, items and one ability, in order', () => {
    const moves = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`m${i}`, i]));
    const t = trimEntry({ usage: 0.5, Moves: moves, Spreads: { 'A:0/0/0/0/0/0': 1 }, Items: {}, Abilities: { a: 3, b: 7 }, Teammates: { X: 1 } });
    assert.deepEqual(Object.keys(t.Moves), ['m9', 'm8', 'm7', 'm6', 'm5', 'm4', 'm3', 'm2']);
    assert.deepEqual(t.Abilities, { b: 7 });
    assert.equal(t.count, 10);                // Smogon: the sum of its Abilities counts
    assert.ok(!('Teammates' in t));
  });
  it('keeps a tournament entry\'s own count', () => {
    assert.equal(trimEntry({ count: 42, Abilities: { a: 40 } }).count, 42);
  });
});

describe("K Calc's opponent moves", () => {
  // Serve public/ the way the site does, so loadChaosData works under node.
  let realFetch;
  before(() => {
    realFetch = globalThis.fetch;
    globalThis.fetch = async url => {
      const file = path.join(ROOT, 'public', String(url).replace(/^\//, ''));
      if (!fs.existsSync(file)) return { ok: false, status: 404, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => JSON.parse(fs.readFileSync(file, 'utf8')) };
    };
  });
  after(() => { globalThis.fetch = realFetch; });

  const movesAgainst = (analysis, opponent) => {
    const names = new Set();
    const walk = x => {
      if (Array.isArray(x)) return x.forEach(walk);
      if (!x || typeof x !== 'object') return;
      if (x.opponentName === opponent && Array.isArray(x.moveCalcs) && 'moveCalcs' in x && x.moveCalcs.some(m => m.grids)) {
        x.moveCalcs.forEach(m => names.add(m.moveName));
      }
      Object.values(x).forEach(walk);
    };
    walk(analysis.defenseExpanded);
    return names;
  };

  it("come from the chosen format's three most-used attacking moves", async () => {
    const [set] = parseSets('Archaludon @ Assault Vest\nAbility: Stamina\nEVs: 32 HP / 32 SpA / 2 SpD\nModest Nature\n- Dragon Pulse');
    const analysis = await runAnalysis([set], ['Rillaboom'], { format: TOURNAMENT.prefix });
    const got = movesAgainst(analysis, 'Rillaboom');
    assert.equal(got.size, 3);
    const top = Object.keys(read(TOURNAMENT.prefix).data.Rillaboom.Moves);
    // Fake Out does damage too; the file's order decides, not a hand-picked list.
    for (const name of got) assert.ok(top.includes(name.toLowerCase().replace(/[^a-z0-9]/g, '')), `${name} not in ${top}`);
  });
});
