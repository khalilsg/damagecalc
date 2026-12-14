/**
 * tests/limitless.test.js
 * Unit tests for turning Limitless team lists into a chaos-shaped usage file
 * (src/limitless.js). No network: team lists are hand-built in the shape the
 * Limitless API returns.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  nameMentionsReg, nameMentionsOtherReg, regsMentioned, usesUnbanned, nameFixer, teamToSets, guessSpread,
  borrowSpread, borrowSpreads, aggregateTeams, teamWeight, commonSetPaste, spreadKey,
} from '../src/limitless.js';
import { buildMetaReport, parseWeightedSets } from '../src/metaReport.js';
import { parseSets } from '../src/parser.js';

describe('nameMentionsReg', () => {
  it('finds the regulation however the organizer wrote it', () => {
    for (const name of ['Tenki\'s Cart Weekly #130 - Reg M-D', 'Sitrus-Series|Champions-MD|#85', 'REG. M-D|CROWN FIGHT',
      'Thavorian Trials 15 (M-D)', 'ApexVGC REG MD TOUR-1', 'Regulation M D cup',
      'VGC Trainer School; champions M/D #1', '𝗡𝗲𝗺𝗲 𝗪𝗲𝗲𝗸𝗹𝘆 𝗠-𝐃 𝗧𝗼𝘂𝗿 🏆 #𝟕𝟖'])
      assert.ok(nameMentionsReg(name, 'M-D'), name);
  });
  it('does not match inside other words or other regulations', () => {
    for (const name of ['Sunday Showdown #9', 'Reg M-C weekly', 'MDMA Cup', 'Commander cup', 'AMD Open', 'Mons at Noon - #1'])
      assert.ok(!nameMentionsReg(name, 'M-D'), name);
  });
  it('spots events that give another regulation', () => {
    assert.ok(nameMentionsOtherReg('Palafin Pals Jet Punch Series Reg M-B #5', 'M-D'));
    assert.ok(nameMentionsOtherReg('Pre-Vegas Reg MC #2', 'M-D'));
    assert.ok(!nameMentionsOtherReg('Sunday Showdown #9', 'M-D'));
    assert.ok(!nameMentionsOtherReg('Reg M-D (was M-C last month)', 'M-D'));
    assert.deepEqual(regsMentioned('Reg M-D (was M-C last month)'), ['D', 'C']);
  });
});

describe('nameFixer', () => {
  const fix = nameFixer(['Hydro Cannon', 'Last Respects', 'Avalanche', 'Fake Out', 'Fake Tears', "Dragon's Maw", 'Commander'], 2, { prefix: true });
  it('corrects small typos', () => {
    assert.equal(fix('Hydro Canon'), 'Hydro Cannon');
    assert.equal(fix('Last Respect'), 'Last Respects');
    assert.equal(fix('Avalance'), 'Avalanche');
    assert.equal(fix('comander'), 'Commander');
  });
  it('fixes case and punctuation as an exact match', () => {
    assert.equal(fix('fake out'), 'Fake Out');
    assert.equal(fix('dragons maw'), "Dragon's Maw");
  });
  it('completes a unique prefix, but not an ambiguous one', () => {
    assert.equal(fix('Dragon'), "Dragon's Maw");
    assert.equal(fix('Fake'), null);
  });
  it('gives up on names in another language', () => {
    assert.equal(fix('Bola Sombra'), null);
  });
});

const NAMES = {
  species: raw => ({ rillaboom: 'Rillaboom', raichu: 'Raichu', floette: 'Floette', 'floette-eternal': 'Floette-Eternal', heatran: 'Heatran' })[String(raw).toLowerCase()] ?? null,
  speciesForItem: (name, item) => (name === 'Floette' && item === 'Floettite' ? 'Floette-Eternal' : null),
  item: nameFixer(['Assault Vest', 'Raichunite Y', 'Floettite', 'Shuca Berry']),
  ability: (raw) => nameFixer(['Grassy Surge', 'Lightning Rod', 'Flower Veil', 'Flash Fire'], 3, { prefix: true })(raw),
  move: (raw) => nameFixer(['Grassy Glide', 'Fake Out', 'Protect', 'Zap Cannon', 'Heat Wave', 'Moonblast'])(raw),
};

describe('teamToSets', () => {
  const { sets, corrections, problems } = teamToSets([
    { id: 'rillaboom', name: 'Rillaboom', item: 'Assault Vest', ability: 'Grassy Surge', attacks: ['Grassy Glide', 'fake out'], nature: 'adamant', tera: null },
    { id: 'raichu', name: 'Raichu', item: 'Raichunite Y', ability: 'Lighting Rod', attacks: ['Zap Cannon', 'Protect'], nature: 'Timid', tera: 'Ice' },
    { id: 'floette', name: 'Floette', item: 'Floettite', ability: 'Flower Veil', attacks: ['Moonblast'], nature: 'Modest' },
    { id: 'heatran', name: 'Heatran', item: 'None', ability: 'Flash Fire', attacks: ['Bomba Lodo'], nature: 'Adament' },
  ], NAMES);

  it('produces parseSets-shaped sets with no stat points and IVs at 31', () => {
    assert.equal(sets[0].name, 'Rillaboom');
    assert.equal(sets[0].level, 50);
    assert.deepEqual(sets[0].evs, { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 });
    assert.equal(sets[0].ivs.spe, 31);
    assert.equal(sets[1].teraType, undefined, 'Tera is dropped');
  });
  it('fixes case, typos and natures, counting only real corrections', () => {
    assert.deepEqual(sets[0].moves, ['Grassy Glide', 'Fake Out']);
    assert.equal(sets[0].nature, 'Adamant');
    assert.equal(sets[1].ability, 'Lightning Rod');
    assert.equal(sets[3].nature, 'Adamant');
    assert.deepEqual(corrections, [
      'ability "Lighting Rod" → Lightning Rod',
      'species "Floette" → Floette-Eternal (holds Floettite)',
      'nature "Adament" → Adamant',
    ]);
  });
  it('gives a stone holder the forme the stone needs', () => {
    assert.equal(sets[2].name, 'Floette-Eternal');
  });
  it('treats "None" as no item and leaves unknown names for the legality check', () => {
    assert.equal(sets[3].item, undefined);
    assert.deepEqual(sets[3].moves, ['Bomba Lodo']);
    assert.deepEqual(problems, ['unknown move "Bomba Lodo"']);
  });
});

describe('usesUnbanned', () => {
  const unbanned = new Set(['heatran', 'heatranite', 'choicespecs']);
  const set = (name, item) => ({ name, item, moves: [] });
  it('spots a Pokémon or item the previous regulation banned', () => {
    assert.ok(usesUnbanned([set('Rillaboom'), set('Heatran')], unbanned));
    assert.ok(usesUnbanned([set('Flutter Mane', 'Choice Specs')], unbanned));
    assert.ok(usesUnbanned([set('Heatran-Mega')], unbanned, n => n.split('-')[0]));
    assert.ok(!usesUnbanned([set('Rillaboom', 'Assault Vest')], unbanned));
  });
});

describe('spreads', () => {
  it('guesses from the nature', () => {
    assert.equal(guessSpread('Modest'), 'Modest:2/0/0/32/0/32');
    assert.equal(guessSpread('Adamant'), 'Adamant:2/32/0/0/0/32');
    assert.equal(guessSpread('Timid'), 'Timid:2/0/0/32/0/32');
    assert.equal(guessSpread('Jolly'), 'Jolly:2/32/0/0/0/32');
    assert.equal(guessSpread('Bold'), 'Bold:32/0/32/0/2/0');
    assert.equal(guessSpread('Quiet'), 'Quiet:32/0/2/32/0/0');
    assert.equal(guessSpread('Serious', 'spa'), 'Serious:2/0/0/32/0/32');
  });
  it('borrows the newest usage file\'s spread with the same nature', () => {
    const sources = [
      { id: 'new', data: { Heatran: { Spreads: { 'Calm:32/0/2/0/32/0': 9 } } } },
      { id: 'old', data: { Heatran: { Spreads: { 'Modest:32/0/0/32/2/0': 5 } } } },
    ];
    assert.deepEqual(borrowSpread('Heatran', 'Modest', sources), { spread: 'Modest:32/0/0/32/2/0', source: 'old' });
    assert.deepEqual(borrowSpread('Heatran', 'Calm', sources), { spread: 'Calm:32/0/2/0/32/0', source: 'new' });
    assert.deepEqual(borrowSpread('Regidrago', 'Timid', sources), { spread: 'Timid:2/0/0/32/0/32', source: 'guess' });
  });
  it('borrows every same-nature spread, in the source file\'s proportions', () => {
    const sources = [{ id: 'mc', data: { Grimmsnarl: { Spreads: {
      'Careful:32/0/19/0/15/0': 6, 'Sassy:29/0/22/0/15/0': 5, 'Careful:32/2/0/0/32/0': 2 } } } }];
    const got = borrowSpreads('Grimmsnarl', 'Careful', sources);
    assert.equal(got.source, 'mc');
    assert.deepEqual(got.spreads, [{ spread: 'Careful:32/0/19/0/15/0', share: 0.75 }, { spread: 'Careful:32/2/0/0/32/0', share: 0.25 }]);
    assert.deepEqual(borrowSpreads('Grimmsnarl', 'Impish', sources), { spreads: [{ spread: 'Impish:32/0/32/0/2/0', share: 1 }], source: 'guess' });
    assert.deepEqual(borrowSpread('Grimmsnarl', 'Careful', sources), { spread: 'Careful:32/0/19/0/15/0', source: 'mc' });
  });
  it('writes the chaos spread key', () => {
    assert.equal(spreadKey('Jolly', { atk: 32, spe: 32, hp: 2 }), 'Jolly:2/32/0/0/0/32');
  });
});

describe('aggregateTeams with borrowed spread mixes', () => {
  const mon = nature => ({ name: 'Grimmsnarl', item: 'Light Clay', moves: ['Spirit Break'], nature, ability: 'Prankster' });
  const spread = (k, nature) => nature === 'Careful'
    ? { spreads: [{ spread: 'Careful:32/0/19/0/15/0', share: 0.75 }, { spread: 'Careful:32/2/0/0/32/0', share: 0.25 }], source: 'mc' }
    : { spreads: [{ spread: guessSpread(nature), share: 1 }], source: 'guess' };
  const { data, spreadSources } = aggregateTeams([
    { weight: 1, sets: [mon('Careful')] }, { weight: 1, sets: [mon('Careful')] }, { weight: 1, sets: [mon('Impish')] },
  ], { key: s => s.name, spread });
  it('splits each Pokémon\'s weight over the spreads', () => {
    assert.deepEqual(data.Grimmsnarl.Spreads, { 'Careful:32/0/19/0/15/0': 1.5, 'Impish:32/0/32/0/2/0': 1, 'Careful:32/2/0/0/32/0': 0.5 });
  });
  it('names the source of every spread, and counts Pokémon by source', () => {
    assert.deepEqual(data.Grimmsnarl.SpreadSources, { 'Careful:32/0/19/0/15/0': 'mc', 'Careful:32/2/0/0/32/0': 'mc', 'Impish:32/0/32/0/2/0': 'guess' });
    assert.deepEqual(spreadSources, { mc: 2, guess: 1 });
  });
});

describe('teamWeight', () => {
  it('counts each team once, or by win rate', () => {
    const s = { record: { wins: 6, losses: 2, ties: 0 } };
    assert.equal(teamWeight(s, 'equal'), 1);
    assert.equal(teamWeight(s, 'record'), 0.75);
    assert.equal(teamWeight({ record: { wins: 1, losses: 0, ties: 2 } }, 'record'), 2 / 3);
    assert.equal(teamWeight({}, 'record'), 0);
  });
});

describe('aggregateTeams', () => {
  const mon = (name, item, moves, nature = 'Adamant', ability = 'Pressure') => ({ name, item, moves, nature, ability });
  const teams = [
    { weight: 1, sets: [mon('Rillaboom', 'Assault Vest', ['Fake Out', 'Grassy Glide']), mon('Raichu', 'Raichunite Y', ['Fake Out'], 'Timid')] },
    { weight: 1, sets: [mon('Rillaboom', 'Miracle Seed', ['Fake Out', 'Wood Hammer']), mon('Heatran', 'Shuca Berry', ['Heat Wave'], 'Modest')] },
    { weight: 0, sets: [mon('Heatran', 'Leftovers', ['Protect'])] },
  ];
  const key = s => (s.item === 'Raichunite Y' ? 'Raichu-Mega-Y' : s.name);
  const spread = (k, nature) => ({ spread: guessSpread(nature), source: k === 'Heatran' ? 'guess' : 'usage' });
  const { data, teams: n, weight, spreadSources } = aggregateTeams(teams, { key, spread });

  it('keys Megas by their Mega forme and orders by usage', () => {
    assert.deepEqual(Object.keys(data), ['Rillaboom', 'Raichu-Mega-Y', 'Heatran']);
  });
  it('computes usage as the share of (weighted) teams', () => {
    assert.equal(n, 2);
    assert.equal(weight, 2);
    assert.equal(data.Rillaboom.usage, 1);
    assert.equal(data.Heatran.usage, 0.5);
    assert.equal(data.Heatran.count, 1);
  });
  it('stores moves and items as chaos-style ids with counts', () => {
    assert.deepEqual(data.Rillaboom.Moves, { fakeout: 2, grassyglide: 1, woodhammer: 1 });
    assert.deepEqual(data.Rillaboom.Items, { assaultvest: 1, miracleseed: 1 });
  });
  it('records teammates and where spreads came from', () => {
    assert.deepEqual(data.Rillaboom.Teammates, { 'Raichu-Mega-Y': 1, Heatran: 1 });
    assert.deepEqual(spreadSources, { usage: 3, guess: 1 });
  });
  it('feeds the meta report like a chaos file', () => {
    const file = { info: { metagame: 'limitlesstest' }, data };
    const r = buildMetaReport(parseSets('Incineroar\nAbility: Intimidate\nEVs: 32 HP / 32 Def / 2 SpD\nImpish Nature\n- Flare Blitz'), file, { top: 3 });
    assert.deepEqual(r.threats.map(t => t.name), ['Rillaboom', 'Raichu-Mega-Y', 'Heatran']);
    assert.deepEqual(r.threats[0].moves.map(m => [m.move, m.pct]), [['Fake Out', 100], ['Grassy Glide', 50], ['Wood Hammer', 50]]);
  });
  it('writes a set paste that reads back as an --extra opponent', () => {
    const display = (kind, id) => ({ fakeout: 'Fake Out', grassyglide: 'Grassy Glide', woodhammer: 'Wood Hammer', assaultvest: 'Assault Vest', pressure: 'Pressure' })[id] ?? id;
    const paste = commonSetPaste('Rillaboom', data.Rillaboom, display);
    assert.match(paste, /^Rillaboom @ Assault Vest\nWeight: 100%\nAbility: Pressure\nEVs: 2 HP \/ 32 Atk \/ 32 Spe\nAdamant Nature\n- Fake Out/);
    const [extra] = parseWeightedSets(paste);
    assert.equal(extra.usage, 1);
    assert.deepEqual(extra.set.moves, ['Fake Out', 'Grassy Glide', 'Wood Hammer']);
  });
});
