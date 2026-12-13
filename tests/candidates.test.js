/**
 * tests/candidates.test.js
 * Slot replacement search (src/candidates.js) on a small hand-built usage file.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { usageSet, rankCandidates } from '../src/candidates.js';
import { buildMetaReport } from '../src/metaReport.js';
import { parseSets } from '../src/parser.js';

const chaos = {
  info: { metagame: 'test' },
  data: {
    Incineroar: { usage: 0.4, count: 100, Moves: { fakeout: 90, flareblitz: 80, knockoff: 60, partingshot: 50, protect: 20 }, Spreads: { 'Careful:32/0/13/0/21/0': 5 }, Items: { sitrusberry: 5, safetygoggles: 2 }, Abilities: { intimidate: 99 } },
    Garchomp:   { usage: 0.3, count: 100, Moves: { earthquake: 95, dragonclaw: 80, rockslide: 60, protect: 50 }, Spreads: { 'Jolly:2/32/0/0/0/32': 5 }, Items: { choicescarf: 5, sitrusberry: 3 } },
    'Charizard-Mega-Y': { usage: 0.2, count: 100, Moves: { heatwave: 90, solarbeam: 80, protect: 70, airslash: 40 }, Spreads: { 'Timid:2/0/0/32/0/32': 5 }, Items: { charizarditey: 9 } },
    Whimsicott: { usage: 0.1, count: 100, Moves: { tailwind: 95, moonblast: 90, protect: 50, encore: 40 }, Spreads: { 'Timid:32/0/2/0/0/32': 5 }, Items: { focussash: 5 } },
  },
};

describe('usageSet', () => {
  it('builds the most-used set: top spread, item, ability, four most-used moves', () => {
    const { set } = usageSet('Incineroar', chaos.data.Incineroar);
    assert.equal(set.item, 'Sitrus Berry');
    assert.equal(set.ability, 'Intimidate');
    assert.equal(set.nature, 'Careful');
    assert.deepEqual(set.evs, { hp: 32, atk: 0, def: 13, spa: 0, spd: 21, spe: 0 });
    assert.deepEqual(set.moves, ['Fake Out', 'Flare Blitz', 'Knock Off', 'Parting Shot']);
    assert.deepEqual(set.ivs, { hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31 });
  });
  it('takes the next item when the team already holds the first (Item Clause)', () => {
    assert.equal(usageSet('Incineroar', chaos.data.Incineroar, { takenItems: new Set(['sitrusberry']) }).set.item, 'Safety Goggles');
    assert.equal(usageSet('Incineroar', chaos.data.Incineroar, { takenItems: new Set(['sitrusberry', 'safetygoggles']) }).set.item, undefined);
  });
  it('gives a Mega its stone and Showdown\'s Mega ability, or rejects it', () => {
    const { set } = usageSet('Charizard-Mega-Y', chaos.data['Charizard-Mega-Y']);
    assert.equal(set.item, 'Charizardite Y');
    assert.equal(set.ability, 'Drought');
    assert.match(usageSet('Charizard-Mega-Y', chaos.data['Charizard-Mega-Y'], { takenItems: new Set(['charizarditey']) }).reason, /stone/);
    assert.match(usageSet('Charizard-Mega-Y', { ...chaos.data['Charizard-Mega-Y'], Items: { leftovers: 1 } }).reason, /no Mega Stone/);
  });
});

const five = parseSets(`Basculegion @ Mystic Water
Ability: Adaptability
EVs: 2 HP / 32 Atk / 32 Spe
Adamant Nature
- Wave Crash
- Aqua Jet`);

describe('rankCandidates', () => {
  const candidates = ['Incineroar', 'Garchomp', 'Charizard-Mega-Y', 'Whimsicott']
    .map(name => ({ name, usage: chaos.data[name].usage, set: usageSet(name, chaos.data[name]).set }));

  it('ranks by unanswered usage removed first; scores match a full meta report', () => {
    const r = rankCandidates({ fixedSets: five, candidates, chaosData: chaos, top: 4 });
    assert.equal(r.tried, 4);
    const net = r.candidates.map(c => c.unansweredRemovedPct - c.unansweredAddedPct);
    assert.deepEqual(net, [...net].sort((a, b) => b - a));
    assert.match(r.scoreNote, /tiebreaker.*weakly/);
    for (const c of r.candidates) {
      const fromFixes = c.fixes.filter(f => f.from === 'unanswered').reduce((s, f) => s + f.usagePct, 0);
      assert.ok(Math.abs(c.unansweredRemovedPct - fromFixes) < 0.2);
      assert.ok(!c.stillUnanswered.some(n => c.fixes.some(f => f.name === n)));
    }
    for (const c of r.candidates) {
      const full = buildMetaReport([...five, candidates.find(x => x.name === c.name).set], chaos, { top: 4 });
      assert.equal(c.teamScore, full.roughScore.teamScore, c.name);
    }
  });
  it('compares an empty slot with the fixed members alone', () => {
    const r = rankCandidates({ fixedSets: five, candidates, chaosData: chaos, top: 4 });
    assert.equal(r.baseline.with, null);
    assert.equal(r.baseline.teamScore, r.withoutSlot.teamScore);
    for (const c of r.candidates) {
      assert.equal(c.delta, c.teamScore - r.baseline.teamScore);
      assert.equal(c.breaks.length, 0, 'adding a member can only help');
      for (const f of c.fixes) assert.notEqual(f.from, f.to);
    }
    assert.equal(r.candidates.find(c => c.name === 'Incineroar').usagePct, 40);
  });
  it('compares a replacement with the member it replaces, listing what gets worse', () => {
    const [current] = parseSets(`Incineroar @ Sitrus Berry
Ability: Intimidate
EVs: 32 HP / 13 Def / 21 SpD
Careful Nature
- Flare Blitz
- Knock Off`);
    const r = rankCandidates({ fixedSets: five, currentSet: current, candidates, chaosData: chaos, top: 4 });
    assert.equal(r.baseline.with, 'Incineroar');
    const full = buildMetaReport([...five, current], chaos, { top: 4 });
    assert.equal(r.baseline.teamScore, full.roughScore.teamScore);
    const anyBreaks = r.candidates.some(c => c.breaks.length > 0);
    const anyNegative = r.candidates.some(c => c.delta < 0);
    assert.ok(!anyNegative || anyBreaks, 'a lower score shows up as something getting worse');
  });
  it('respects the limit', () => {
    assert.equal(rankCandidates({ fixedSets: five, candidates, chaosData: chaos, top: 4, limit: 2 }).candidates.length, 2);
  });
});

describe('rankCandidates — Megas', () => {
  it('scores a second Mega under the one-Mega-Evolution rule', () => {
    const mega = { name: 'Charizard-Mega-Y', usage: 0.2, set: usageSet('Charizard-Mega-Y', chaos.data['Charizard-Mega-Y']).set };
    const garchomp = { name: 'Garchomp', usage: 0.3, set: usageSet('Garchomp', chaos.data.Garchomp).set };
    const other = parseSets('Blastoise-Mega @ Blastoisinite\nAbility: Mega Launcher\nEVs: 2 HP / 32 SpA / 32 Spe\nModest Nature\n- Water Pulse');
    const r = rankCandidates({ fixedSets: other, candidates: [mega, garchomp], chaosData: chaos, top: 4 });
    const zard = r.candidates.find(c => c.name === 'Charizard-Mega-Y');
    assert.ok(['Charizard-Mega-Y', 'Blastoise-Mega'].includes(zard.playsMega));
    assert.equal(r.candidates.find(c => c.name === 'Garchomp').playsMega, undefined, 'one Mega: nothing to choose');
    const full = buildMetaReport([...other, mega.set], chaos, { top: 4 });
    assert.equal(zard.teamScore, full.roughScore.teamScore);
  });
});
