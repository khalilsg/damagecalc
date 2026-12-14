/**
 * tests/pokebench-optimize.test.js
 * PokéBench's optimizer as data (pokebench/optimize.js computeOptimize).
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeOptimize, koTier, defenseHit, KO_TIERS } from '../pokebench/optimize.js';
import { makePokemon, runCalc } from '../pokebench/calc.js';
import { parseOpponents } from '../pokebench/chaos.js';
import { defenseArchetypes, offenseArchetypes, runOffensiveCheck } from '../pokebench/simulate.js';

const opp = (name, moves, spread, item, entry) => ({
  name, usagePct: 0.3,
  moves: Object.entries(moves).map(([n, pct]) => ({ name: n, pct })),
  items: item ? [{ name: item, pct: 1 }] : [],
  spreads: [spread],
  entry,
});
const garchomp = opp('Garchomp', { earthquake: 95, dragonclaw: 80, protect: 50 },
  { nature: 'Adamant', evs: { hp: 2, atk: 32, def: 0, spa: 0, spd: 0, spe: 32 } }, 'Life Orb',
  { count: 100, Moves: { earthquake: 95, dragonclaw: 80, protect: 50 }, Abilities: { roughskin: 99 } });
const sylveon = opp('Sylveon', { hypervoice: 90, moonblast: 5 },
  { nature: 'Modest', evs: { hp: 32, atk: 0, def: 2, spa: 32, spd: 0, spe: 0 } }, null,
  { count: 100, Moves: { hypervoice: 90, moonblast: 5 }, Abilities: { pixilate: 95 } });

const incineroar = {
  resolvedName: 'Incineroar', nature: 'Careful', item: 'Sitrus Berry',
  evs: { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 },
  moves: ['Flare Blitz', 'Knock Off', 'Fake Out'],
};

describe('helpers', () => {
  it('reads KO tiers from the calc\'s text', () => {
    assert.equal(koTier(null), 'none');
    assert.equal(koTier({ kochanceText: 'guaranteed OHKO', maxPct: 120 }), 'OHKO');
    assert.equal(koTier({ kochanceText: '43.8% chance to OHKO', maxPct: 104 }), 'chance-OHKO');
    assert.equal(koTier({ kochanceText: 'guaranteed 2HKO', maxPct: 60 }), '2HKO');
    assert.equal(koTier({ kochanceText: '', maxPct: 30 }), 'none');
  });
  it('knows which defense a move hits', () => {
    assert.equal(defenseHit('Earthquake'), 'def');
    assert.equal(defenseHit('Moonblast'), 'spd');
    assert.equal(defenseHit('Psyshock'), 'def');
    assert.equal(defenseHit('Protect'), null);
  });
});

describe('computeOptimize — defense', () => {
  const r = computeOptimize(incineroar, [garchomp, sylveon]);

  it('gives opponents their usual ability', () => {
    assert.deepEqual(r.opponents.map(o => [o.name, o.ability]), [['Garchomp', 'Rough Skin'], ['Sylveon', 'Pixilate']]);
  });
  it('tests a move only against the defense it hits', () => {
    for (const t of r.defense.thresholds) assert.equal(t.defStat, defenseHit(t.move), `${t.opponent} ${t.move}`);
  });
  it('leaves out moves on under 10% of the opponent\'s sets', () => {
    const all = [...r.defense.thresholds, ...r.defense.alreadySurvives, ...r.defense.cannotSurvive];
    assert.ok(!all.some(t => t.move === 'Moonblast'));
  });
  it('finds the cheapest HP + defense that survives, checked by brute force', () => {
    const rows = r.defense.thresholds.filter(t => t.opponent === 'Garchomp' && t.move === 'Earthquake');
    assert.equal(rows.length, 2, 'one per nature (Serious, Bold)');
    for (const t of rows) {
      const atk = makePokemon('Garchomp', garchomp.spreads[0], 'Life Orb', {}, 'Rough Skin');
      let cheapest = Infinity;
      for (let hp = 0; hp <= 32; hp++) for (let d = 0; d <= 32; d++) {
        const def = makePokemon('Incineroar', { nature: t.nature, evs: { hp, atk: 0, def: d, spa: 0, spd: 0, spe: 0 } }, 'Sitrus Berry');
        if (runCalc(atk, def, 'Earthquake').maxPct < 100) cheapest = Math.min(cheapest, hp + d);
      }
      assert.equal(t.total, cheapest, t.nature);
      assert.equal(t.hp + t.points, t.total);
      assert.equal(t.pointsLeft, 66 - t.total);
      assert.ok(t.maxPct < 100);
    }
    assert.ok(rows.find(t => t.nature === 'Bold').total < rows.find(t => t.nature === 'Serious').total);
  });
  it('lists hits survived with nothing invested', () => {
    assert.ok(r.defense.alreadySurvives.some(t => t.opponent === 'Sylveon' && t.move === 'Hyper Voice'));
  });
});

describe('computeOptimize — offense', () => {
  const r = computeOptimize({ ...incineroar, evs: { hp: 32, atk: 0, def: 0, spa: 0, spd: 30, spe: 0 } }, [garchomp]);
  it('reports, per opponent, move and nature, the points where the KO tier goes up', () => {
    assert.equal(r.offense.stat, 'atk');
    assert.ok(!r.offense.thresholds.some(t => t.move === 'Fake Out'), 'Fake Out is not a KO move here');
    for (const t of r.offense.thresholds) {
      const ranks = t.steps.map(s => KO_TIERS.indexOf(s.tier));
      assert.deepEqual(ranks, [...ranks].sort((a, b) => a - b));
      for (const s of t.steps) assert.equal(t.firstPoints[s.tier], s.points);
    }
  });
  it('says whether each threshold fits in 66 points with the rest of the spread', () => {
    assert.equal(r.offense.otherPoints, 62);
    for (const t of r.offense.thresholds) for (const s of t.steps) assert.equal(s.fits, 62 + s.points <= 66);
  });
});

describe('opponent spread sources', () => {
  const file = { info: { metagame: 'limitlessvgc2026regmd' }, data: {
    Grimmsnarl: { usage: 0.3, count: 10, Moves: { spiritbreak: 9 }, Items: { lightclay: 10 },
      Spreads: { 'Careful:32/0/19/0/15/0': 6, 'Impish:32/0/32/0/2/0': 4 },
      SpreadSources: { 'Careful:32/0/19/0/15/0': 'gen9championsvgc2026regmcbo3', 'Impish:32/0/32/0/2/0': 'guess' } },
    Sylveon: { usage: 0.2, count: 10, Moves: { hypervoice: 9 }, Items: {}, Spreads: { 'Modest:32/0/2/32/0/0': 10 } },
  } };
  const opps = parseOpponents(file, 2);
  it('tags each spread with the file it came from', () => {
    assert.deepEqual(opps[0].spreads.map(x => x.source), ['gen9championsvgc2026regmcbo3', 'guess']);
    // No SpreadSources: a Smogon file, so the spreads are its own.
    assert.deepEqual(opps[1].spreads.map(x => x.source), ['limitlessvgc2026regmd']);
  });
  it('the optimizer says which spread it used, its share and its source', () => {
    opps[0].entry = file.data.Grimmsnarl;
    const out = computeOptimize({ ...incineroar }, [opps[0]]);
    assert.deepEqual(out.opponents[0].spread, { nature: 'Careful', evs: { hp: 32, atk: 0, def: 19, spa: 0, spd: 15, spe: 0 },
      source: 'gen9championsvgc2026regmcbo3', sharePct: 60 });
  });
});

describe('ranges use the calc page\'s archetypes', () => {
  it('a move meets the defense it hits, and no bulk', () => {
    assert.deepEqual(defenseArchetypes('Moonblast').map(a => a.label), ['Max SpDef', 'Min Defense']);
    assert.deepEqual(defenseArchetypes('Earthquake').map(a => a.label), ['Max Def', 'Min Defense']);
    assert.deepEqual(defenseArchetypes('Psyshock').map(a => a.label), ['Max Def', 'Min Defense']);
  });
  it('an attacker runs from no offense to the stat its move uses', () => {
    assert.deepEqual(offenseArchetypes('Moonblast').map(a => a.label), ['Min Offense', 'Max SpAtk']);
    assert.deepEqual(offenseArchetypes('Earthquake').map(a => a.label), ['Min Offense', 'Max Atk']);
    assert.deepEqual(offenseArchetypes('Body Press').map(a => a.label), ['Min Offense', 'Max Def']);
    assert.deepEqual(offenseArchetypes('Foul Play').map(a => a.label), ['Min Offense']);
  });
  it('the offensive check spans max SpD to no bulk, whatever its usage spreads', () => {
    const opp = { name: 'Grimmsnarl', usagePct: 0.3, moves: [], items: [{ name: 'Light Clay', pct: 1 }],
      spreads: [{ nature: 'Careful', evs: { hp: 32, atk: 0, def: 19, spa: 0, spd: 15, spe: 0 } }] };
    const spec = { resolvedName: 'Regieleki', nature: 'Modest', evs: { hp: 0, atk: 0, def: 0, spa: 32, spd: 0, spe: 32 }, item: 'Choice Specs', boosts: {}, moves: ['Thunderbolt'] };
    const [res] = runOffensiveCheck(spec, [opp]);
    const at = (nature, evs) => runCalc(makePokemon('Regieleki', { nature: 'Modest', evs: spec.evs }, 'Choice Specs'), makePokemon('Grimmsnarl', { nature, evs }, 'Light Clay'), 'Thunderbolt');
    assert.equal(res.moveRows[0].minPct, at('Calm', { hp: 32, spd: 32 }).minPct);
    assert.equal(res.moveRows[0].maxPct, at('Serious', {}).maxPct);
  });
});
