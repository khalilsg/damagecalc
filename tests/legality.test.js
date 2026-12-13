/**
 * tests/legality.test.js
 *
 * Unit tests for the Champions legality checker. The rules are built from
 * small hand-made tables (the same shapes cli/lib/psData.js parses out of
 * Pokémon Showdown's data), so nothing here touches the network.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import fs from 'node:fs';
import { checkTeam, toId } from '../src/legality.js';
import { buildRules, parseChampionsFormats, pickFormat, parseItems, supportedFormats } from '../cli/lib/psData.js';
import { matchFormatId } from '../src/formatMatch.js';
import { parseSets } from '../src/parser.js';

const pokedex = {
  incineroar: { name: 'Incineroar', abilities: { 0: 'Blaze', H: 'Intimidate' }, prevo: 'Torracat' },
  torracat:   { name: 'Torracat', abilities: { 0: 'Blaze' } },
  charizard:  { name: 'Charizard', abilities: { 0: 'Blaze', H: 'Solar Power' } },
  charizardmegay: { name: 'Charizard-Mega-Y', baseSpecies: 'Charizard', forme: 'Mega-Y', abilities: { 0: 'Drought' }, requiredItem: 'Charizardite Y' },
  rotom:      { name: 'Rotom', abilities: { 0: 'Levitate' } },
  meowstic:   { name: 'Meowstic', abilities: { 0: 'Keen Eye', 1: 'Infiltrator', H: 'Prankster' } },
  meowsticfmega: { name: 'Meowstic-F-Mega', baseSpecies: 'Meowstic', forme: 'F-Mega', abilities: { 0: 'Trace' }, requiredItem: 'Meowsticite' },
  rotomwash:  { name: 'Rotom-Wash', baseSpecies: 'Rotom', forme: 'Wash', abilities: { 0: 'Levitate' }, changesFrom: 'Rotom' },
  fluttermane: { name: 'Flutter Mane', abilities: { 0: 'Protosynthesis' } },
  mewtwo:     { name: 'Mewtwo', abilities: { 0: 'Pressure' }, tags: ['Restricted Legendary'] },
  heatran:    { name: 'Heatran', abilities: { 0: 'Flash Fire' } },
  garchomp:   { name: 'Garchomp', abilities: { 0: 'Rough Skin' } },
  amoonguss:  { name: 'Amoonguss', abilities: { 0: 'Regenerator' } },
};
const learnsets = {
  incineroar: { learnset: { fakeout: ['9M'], flareblitz: ['9M'], partingshot: ['9M'], protect: ['9M'] } },
  torracat:   { learnset: { bite: ['9L1'] } },
  charizard:  { learnset: { heatwave: ['9M'], protect: ['9M'], solarbeam: ['9M'], airslash: ['9M'] } },
  rotom:      { learnset: { thunderbolt: ['9M'], protect: ['9M'], willowisp: ['9M'] } },
  rotomwash:  { learnset: { hydropump: ['9R'] } },
  mewtwo:     { learnset: { psystrike: ['9L1'] } },
  heatran:    { learnset: { heatwave: ['9M'], protect: ['9M'] } },
  garchomp:   { learnset: { protect: ['9M'] } },
  amoonguss:  { learnset: { spore: ['9M'], protect: ['9M'] } },
};
const formatsData = {
  incineroar: { tier: 'OU' }, charizard: { tier: 'OU' }, charizardmegay: { tier: 'OU' },
  rotom: { tier: 'RU' }, mewtwo: { tier: 'Uber' }, heatran: { tier: 'OU' },
  garchomp: { tier: 'OU' }, amoonguss: { tier: 'OU' },
  fluttermane: { isNonstandard: 'Past', tier: 'Illegal' },
};
const baseItems = new Map([
  ['sitrusberry',   { name: 'Sitrus Berry', nonstandard: undefined }],
  ['charizarditey', { name: 'Charizardite Y', nonstandard: 'Past', megaStone: { Charizard: 'Charizard-Mega-Y' } }],
  ['choicespecs',   { name: 'Choice Specs', nonstandard: undefined }],
  ['boosterenergy', { name: 'Booster Energy', nonstandard: undefined }],
  ['leftovers',     { name: 'Leftovers', nonstandard: undefined }],
]);
const modItems = new Map([
  ['charizarditey', { name: null, nonstandard: null }],     // re-enabled
  ['boosterenergy', { name: null, nonstandard: 'Past' }],   // removed
]);
const moves = new Map(Object.entries({
  fakeout: 'Fake Out', flareblitz: 'Flare Blitz', partingshot: 'Parting Shot', protect: 'Protect',
  bite: 'Bite', heatwave: 'Heat Wave', solarbeam: 'Solar Beam', airslash: 'Air Slash',
  thunderbolt: 'Thunderbolt', willowisp: 'Will-O-Wisp', hydropump: 'Hydro Pump', spore: 'Spore',
  psystrike: 'Psystrike',
}));

function rulesFor(banlist = []) {
  return buildRules({
    format: { name: '[Gen 9 Champions] VGC Test', banlist },
    pokedex, learnsets, formatsData, baseItems, modItems, moves,
  });
}

const check = (paste, banlist) => checkTeam(parseSets(paste), rulesFor(banlist));
const codes = list => list.map(i => i.code);
// Errors about the sets themselves, leaving out "fewer than six Pokémon".
const setErrors = r => r.errors.filter(e => e.code !== 'team-incomplete');

const INCINEROAR = `Incineroar @ Sitrus Berry
Ability: Intimidate
EVs: 32 HP / 13 Def / 21 SpD
Careful Nature
- Fake Out
- Parting Shot
- Flare Blitz
- Protect`;

describe('checkTeam — a clean set', () => {
  it('has no set-level errors', () => {
    const r = check(INCINEROAR);
    assert.equal(r.setsLegal, true);
    assert.deepEqual(codes(r.errors), ['team-incomplete']);
  });
  it('is not legal with fewer than six (Flat Rules: Min Team Size = 6)', () => {
    const r = check(INCINEROAR);
    assert.equal(r.complete, false);
    assert.equal(r.legal, false);
  });
  it('is legal with six clean, distinct sets', () => {
    const body = (ability, move) => `Ability: ${ability}\nEVs: 32 HP / 32 Def / 2 SpD\nBold Nature\n- ${move}`;
    const r = check([
      INCINEROAR,
      `Charizard @ Leftovers\n${body('Blaze', 'Heat Wave')}`,
      `Rotom\n${body('Levitate', 'Thunderbolt')}`,
      `Heatran\n${body('Flash Fire', 'Heat Wave')}`,
      `Garchomp\n${body('Rough Skin', 'Protect')}`,
      `Amoonguss\n${body('Regenerator', 'Spore')}`,
    ].join('\n\n'));
    assert.deepEqual(r.errors, []);
    assert.equal(r.legal, true);
    assert.equal(r.complete, true);
  });
});

describe('checkTeam — species', () => {
  it('rejects a Pokémon outside the roster', () => {
    const r = check('Flutter Mane\nAbility: Protosynthesis\nEVs: 32 SpA / 2 SpD / 32 Spe\nTimid Nature\n- Protect');
    assert.ok(codes(r.errors).includes('illegal-species'));
  });
  it('rejects a Restricted Legendary under Flat Rules', () => {
    const r = check('Mewtwo\nAbility: Pressure\nEVs: 32 SpA / 2 SpD / 32 Spe\nTimid Nature\n- Psystrike');
    assert.ok(codes(r.errors).includes('illegal-species'));
  });
  it('rejects an unknown name', () => {
    const r = check('Fakemon\nAbility: Blaze\n- Protect');
    assert.deepEqual(codes(setErrors(r)), ['unknown-species']);
  });
  it('applies the format banlist', () => {
    const paste = 'Heatran\nAbility: Flash Fire\nEVs: 32 HP / 32 SpA / 2 SpD\nModest Nature\n- Heat Wave\n- Protect';
    assert.ok(!codes(check(paste).errors).includes('banned-species'));
    assert.ok(codes(check(paste, ['Heatran']).errors).includes('banned-species'));
  });
  it('enforces Species Clause across formes', () => {
    const r = check(`Rotom-Wash\nAbility: Levitate\n- Hydro Pump\n\nRotom\nAbility: Levitate\n- Thunderbolt`);
    assert.ok(codes(r.errors).includes('species-clause'));
  });
});

describe('checkTeam — moves and abilities', () => {
  it('rejects a move the species cannot learn', () => {
    const r = check(INCINEROAR.replace('- Protect', '- Spore'));
    assert.ok(codes(r.errors).includes('illegal-move'));
  });
  it('rejects a move that does not exist', () => {
    const r = check(INCINEROAR.replace('- Protect', '- Hyper Drill Punch'));
    assert.ok(codes(r.errors).includes('unknown-move'));
  });
  it('accepts a pre-evolution move', () => {
    const r = check(INCINEROAR.replace('- Protect', '- Bite'));
    assert.deepEqual(setErrors(r), []);
  });
  it('gives a forme its own moves plus its base forme\'s', () => {
    const r = check('Rotom-Wash @ Leftovers\nAbility: Levitate\nEVs: 32 HP / 32 SpA / 2 SpD\nModest Nature\n- Hydro Pump\n- Thunderbolt\n- Protect\n- Will-O-Wisp');
    assert.deepEqual(setErrors(r), []);
  });
  it('rejects an ability the species does not have', () => {
    const r = check(INCINEROAR.replace('Intimidate', 'Levitate'));
    assert.ok(codes(r.errors).includes('illegal-ability'));
  });
  it('flags duplicate and surplus moves', () => {
    const r = check(INCINEROAR + '\n- Protect');
    assert.ok(codes(r.errors).includes('too-many-moves'));
    assert.ok(codes(r.errors).includes('duplicate-move'));
  });
});

describe('checkTeam — Showdown export details', () => {
  it('reads a nicknamed, gendered Pokémon by its species', () => {
    const r = check(INCINEROAR.replace('Incineroar @', 'Kitty (Incineroar) (M) @'));
    assert.equal(r.setsLegal, true);
  });
  it('labels issues with the nickname and species', () => {
    const r = check(INCINEROAR.replace('Incineroar @', 'Kitty (Incineroar) @').replace('- Protect', '- Spore'));
    assert.equal(r.errors.find(e => e.code === 'illegal-move').species, 'Kitty (Incineroar)');
  });
  it('requires all IVs at 31', () => {
    const r = check(INCINEROAR.replace('Careful Nature', 'Careful Nature\nIVs: 0 Spe'));
    assert.ok(codes(r.errors).includes('ivs'));
    assert.match(r.errors.find(e => e.code === 'ivs').message, /0 Spe/);
  });
  it('rejects zero stat points with a Serious nature, as Showdown does', () => {
    const blank = INCINEROAR.replace('EVs: 32 HP / 13 Def / 21 SpD\n', '').replace('Careful Nature', 'Serious Nature');
    assert.ok(codes(check(blank).errors).includes('no-stat-points'));
    assert.ok(codes(check(blank.replace('Serious Nature\n', '')).errors).includes('no-stat-points'));
    const hardy = check(blank.replace('Serious', 'Hardy'));
    assert.ok(!codes(hardy.errors).includes('no-stat-points'));
  });
});

describe('checkTeam — items and Megas', () => {
  const BASE_NAME_MEGA = 'Charizard @ Charizardite Y\nAbility: Drought\nEVs: 2 HP / 32 SpA / 32 Spe\nTimid Nature\n- Heat Wave\n- Solar Beam\n- Air Slash\n- Protect';
  it('treats a base species holding its stone as the Mega (Showdown export form)', () => {
    const r = check(BASE_NAME_MEGA);
    assert.deepEqual(r.megas, ['Charizard-Mega-Y']);
    assert.equal(r.setsLegal, true, 'the Mega\'s own ability is accepted');
  });
  it('applies the banlist to the Mega forme of a base-name Mega', () => {
    const r = check(BASE_NAME_MEGA, ['Charizard-Mega-Y']);
    assert.ok(codes(r.errors).includes('banned-species'));
  });
  const MEGA = 'Charizard-Mega-Y @ Charizardite Y\nAbility: Blaze\nEVs: 2 HP / 32 SpA / 32 Spe\nTimid Nature\n- Heat Wave\n- Solar Beam\n- Air Slash\n- Protect';
  it('accepts a Mega holding its stone, listed with its pre-Mega ability', () => {
    const r = check(MEGA);
    assert.deepEqual(setErrors(r), []);
    assert.deepEqual(r.megas, ['Charizard-Mega-Y']);
  });
  it('recognizes a Mega whose forme name doesn\'t start with "Mega" (Meowstic-F-Mega)', () => {
    const r = check('Meowstic-F-Mega\nAbility: Trace\n- Protect');
    assert.deepEqual(r.megas, ['Meowstic-F-Mega']);
    assert.ok(codes(r.errors).includes('mega-stone'));
  });
  it('requires the Mega Stone', () => {
    const r = check(MEGA.replace('Charizardite Y', 'Sitrus Berry'));
    assert.ok(codes(r.errors).includes('mega-stone'));
  });
  it('rejects an item the Champions data removes', () => {
    const r = check(INCINEROAR.replace('Sitrus Berry', 'Booster Energy'));
    assert.ok(codes(r.errors).includes('illegal-item'));
  });
  it('rejects an item on the format banlist', () => {
    const r = check(INCINEROAR.replace('Sitrus Berry', 'Choice Specs'), ['Choice Specs']);
    assert.ok(codes(r.errors).includes('banned-item'));
  });
  it('enforces Item Clause', () => {
    const r = check(INCINEROAR + '\n\n' + 'Heatran @ Sitrus Berry\nAbility: Flash Fire\n- Protect');
    assert.ok(codes(r.errors).includes('item-clause'));
  });
});

describe('checkTeam — stat points', () => {
  it('caps one stat at 32', () => {
    const r = check(INCINEROAR.replace('32 HP / 13 Def', '33 HP / 12 Def'));
    assert.ok(codes(r.errors).includes('ev-cap'));
  });
  it('caps the total at 66', () => {
    const r = check(INCINEROAR.replace('13 Def', '14 Def'));
    assert.ok(codes(r.errors).includes('ev-total'));
  });
  it('reports mainline-scale EVs once', () => {
    const r = check(INCINEROAR.replace('32 HP / 13 Def / 21 SpD', '252 HP / 4 Def / 252 SpD'));
    assert.deepEqual(codes(setErrors(r)), ['ev-scale']);
  });
  it('warns about unspent points', () => {
    const r = check(INCINEROAR.replace('13 Def', '10 Def'));
    assert.ok(codes(r.warnings).includes('ev-unspent'));
  });
});

describe('format parsing', () => {
  const text = `
	{
		name: "[Gen 9 Champions] VGC 2026 Reg M-D",
		mod: 'champions',
		ruleset: ['Flat Rules'],
	},
	{
		name: "[Gen 9 Champions] VGC 2026 Reg M-C (Bo3)",
		mod: 'champions',
		ruleset: ['Flat Rules'],
		banlist: [
			'Heatran', 'Choice Specs',
		],
	},
	{
		name: "[Gen 9] OU",
		mod: 'gen9',
	},`;
  const formats = parseChampionsFormats(text);
  it('reads only Champions formats, with prefixes that match chaos file names', () => {
    assert.deepEqual(formats.map(f => f.prefix), ['gen9championsvgc2026regmd', 'gen9championsvgc2026regmcbo3']);
  });
  it('reads the banlist', () => {
    assert.deepEqual(formats[1].banlist, ['Heatran', 'Choice Specs']);
    assert.deepEqual(formats[0].banlist, []);
  });
  it('defaults to the first VGC format and matches loose labels', () => {
    assert.equal(pickFormat(formats).prefix, 'gen9championsvgc2026regmd');
    assert.equal(pickFormat(formats, 'Reg M-C Bo3').prefix, 'gen9championsvgc2026regmcbo3');
    assert.equal(pickFormat(formats, 'nope'), null);
  });
  it('reads the megaStone map from an items file', () => {
    const items = parseItems('export const Items = {\n\tcharizarditey: {\n\t\tname: "Charizardite Y",\n\t\tmegaStone: { "Charizard": "Charizard-Mega-Y" },\n\t},\n};');
    assert.deepEqual(items.get('charizarditey').megaStone, { Charizard: 'Charizard-Mega-Y' });
  });
  it('reads isNonstandard from an items file', () => {
    const items = parseItems('export const Items = {\n\tabomasite: {\n\t\tname: "Abomasite",\n\t\tmegaStone: { "Abomasnow": "Abomasnow-Mega" },\n\t\tisNonstandard: "Past",\n\t},\n\tleftovers: {\n\t\tname: "Leftovers",\n\t},\n\tgengarite: {\n\t\tinherit: true,\n\t\tisNonstandard: null,\n\t},\n};');
    assert.equal(items.get('abomasite').nonstandard, 'Past');
    assert.equal(items.get('leftovers').nonstandard, undefined);
    assert.equal(items.get('gengarite').nonstandard, null);
    assert.equal(toId('Charizardite Y'), 'charizarditey');
  });
});

describe('format matching', () => {
  const ids = ['gen9championsvgc2026regmd', 'gen9championsvgc2026regmdbo3', 'gen9championsbssregmd',
    'gen9championsbssregmc', 'gen9championsvgc2026regmc', 'gen9championsvgc2026regmcbo3'];
  it('prefers VGC over BSS for a short label', () => {
    // BSS Reg M-C comes first in formats.ts; "regmc" used to pick it.
    assert.equal(matchFormatId(ids, 'regmc').id, 'gen9championsvgc2026regmc');
    assert.equal(matchFormatId(ids, 'Reg M-D').id, 'gen9championsvgc2026regmd');
  });
  it('still reaches BSS when asked by name', () => {
    assert.equal(matchFormatId(ids, 'bssregmc').id, 'gen9championsbssregmc');
  });
  it('reports an ambiguous label instead of guessing', () => {
    const twoYears = [...ids, 'gen9championsvgc2027regmd'];
    const m = matchFormatId(twoYears, 'regmd');
    assert.equal(m.id, null);
    assert.deepEqual(m.candidates, ['gen9championsvgc2026regmd', 'gen9championsvgc2027regmd']);
    assert.throws(() => pickFormat(twoYears.map(prefix => ({ prefix, name: prefix })), 'regmd'), /several formats/);
  });
  it('does not match a plain substring ("ou" is not "doublesdraft")', () => {
    assert.deepEqual(matchFormatId(['gen9champions4v4doublesdraft'], 'ou'), { id: null, candidates: [] });
  });
});

describe('real Showdown files (fixture excerpts)', () => {
  const formatsText = fs.readFileSync(new URL('./fixtures/showdown/formats-excerpt.ts', import.meta.url), 'utf8');
  const itemsText   = fs.readFileSync(new URL('./fixtures/showdown/items-excerpt.ts', import.meta.url), 'utf8');
  const all = parseChampionsFormats(formatsText);
  const supported = supportedFormats(all);

  it('keeps only Flat Rules formats', () => {
    assert.deepEqual(supported.map(f => f.prefix), [
      'gen9championsvgc2026regmd', 'gen9championsvgc2026regmdbo3', 'gen9championsbssregmd',
      'gen9championsbssregmc', 'gen9championsvgc2026regmc', 'gen9championsvgc2026regmcbo3',
    ]);
    assert.ok(all.some(f => f.prefix === 'gen9championsou'), 'OU is parsed but not supported');
  });
  it('reads Reg M-D with no banlist and Reg M-C with its full banlist', () => {
    const md = supported.find(f => f.prefix === 'gen9championsvgc2026regmd');
    const mc = supported.find(f => f.prefix === 'gen9championsvgc2026regmc');
    assert.deepEqual(md.banlist, []);
    assert.equal(mc.banlist.length, 36);
    assert.ok(mc.banlist.includes('Heatran') && mc.banlist.includes('Weakness Policy'));
    assert.deepEqual(md.ruleset, ['Flat Rules', 'VGC Timer', 'Open Team Sheets']);
  });
  it('defaults to Reg M-D, the first VGC format', () => {
    assert.equal(pickFormat(supported).prefix, 'gen9championsvgc2026regmd');
  });
  it('reads item names, availability and Mega Stones', () => {
    const items = parseItems(itemsText);
    assert.deepEqual(items.get('charizarditey'), { name: 'Charizardite Y', nonstandard: 'Past', megaStone: { Charizard: 'Charizard-Mega-Y' } });
    assert.deepEqual(items.get('leftovers'), { name: 'Leftovers', nonstandard: undefined, megaStone: null });
    assert.equal(items.get('boosterenergy').name, 'Booster Energy');
  });
});
