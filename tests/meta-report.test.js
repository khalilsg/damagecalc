/**
 * tests/meta-report.test.js
 * Unit + integration tests for the team-versus-metagame report.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { buildMetaReport, answerQuality, threatStatus, koLabel, likelyMoves, setCount, parseWeightedSets, usualAbility, megaAbility, spreadList, spreadSourceLabel, spreadText, prepareMeta, prepareSet, answerRow } from '../src/metaReport.js';
import { parseSets } from '../src/parser.js';
import { Generations, Pokemon, Move, Field, calculate } from '@smogon/calc';

describe('answerQuality', () => {
  it('strong: OHKO while moving first', () => {
    assert.equal(answerQuality({ out: 110, taken: 150, outspeeds: true }), 'strong');
  });
  it('strong: OHKO after surviving a hit', () => {
    assert.equal(answerQuality({ out: 110, taken: 80, outspeeds: false }), 'strong');
  });
  it('none: OHKO on paper, but slower and OHKOed first', () => {
    assert.equal(answerQuality({ out: 110, taken: 120, outspeeds: false }), 'none');
  });
  it('strong: chunks while taking little', () => {
    assert.equal(answerQuality({ out: 60, taken: 30, outspeeds: false }), 'strong');
  });
  it('ok: chunks and survives', () => {
    assert.equal(answerQuality({ out: 60, taken: 80, outspeeds: true }), 'ok');
  });
  it('none: too little damage', () => {
    assert.equal(answerQuality({ out: 40, taken: 10, outspeeds: true }), 'none');
  });
});

describe('threatStatus', () => {
  it('covered needs two answers with one strong', () => {
    assert.equal(threatStatus(['strong', 'ok', 'none']), 'covered');
    assert.equal(threatStatus(['strong', 'strong']), 'covered');
  });
  it('thin with a single answer or only ok answers', () => {
    assert.equal(threatStatus(['strong', 'none']), 'thin');
    assert.equal(threatStatus(['ok', 'ok', 'ok']), 'thin');
  });
  it('unanswered with none', () => {
    assert.equal(threatStatus(['none', 'none']), 'unanswered');
  });
});

const chaos = {
  info: { metagame: 'test', 'number of battles': 100 },
  data: {
    Incineroar: { usage: 0.4, Moves: { fakeout: 9, flareblitz: 8, darkestlariat: 7 }, Spreads: { 'Careful:32/0/13/0/21/0': 5 }, Items: { sitrusberry: 5 } },
    Whimsicott: { usage: 0.3, Moves: { tailwind: 9, moonblast: 8 }, Spreads: { 'Timid:32/0/0/2/0/32': 5 }, Items: { focussash: 5 } },
    Garchomp:   { usage: 0.2, Moves: { earthquake: 9, dragonclaw: 8 }, Spreads: { 'Jolly:2/32/0/0/0/32': 5 }, Items: { choicescarf: 5 } },
    Pikachu:    { usage: 0.01, Moves: { thunderbolt: 1 }, Spreads: { 'Timid:0/0/0/32/2/32': 1 }, Items: { lightball: 1 } },
  },
};

const team = parseSets(`Basculegion @ Mystic Water
Ability: Adaptability
EVs: 2 HP / 32 Atk / 32 Spe
Adamant Nature
- Wave Crash
- Aqua Jet

Charizard-Mega-Y @ Charizardite Y
Ability: Blaze
EVs: 2 HP / 32 SpA / 32 Spe
Timid Nature
- Heat Wave
- Solar Beam`);

describe('buildMetaReport', () => {
  const r = buildMetaReport(team, chaos, { top: 3 });

  it('tests against the top N by usage, in order', () => {
    assert.deepEqual(r.threats.map(t => t.name), ['Incineroar', 'Whimsicott', 'Garchomp']);
    assert.equal(r.top, 3);
  });
  it('has one answer row per team member for every threat', () => {
    for (const t of r.threats) assert.deepEqual(t.answers.map(a => a.mon), ['Basculegion', 'Charizard-Mega-Y']);
  });
  it('usage shares add up and the score stays in range', () => {
    const { covered, thin, unanswered } = r.usageShare;
    assert.ok(Math.abs(covered + thin + unanswered - 100) < 0.3);
    assert.ok(r.roughScore.teamScore >= 0 && r.roughScore.teamScore <= 100);
  });
  it('lists every non-covered threat as a problem', () => {
    assert.deepEqual(r.problems.map(p => p.name), r.threats.filter(t => t.status !== 'covered').map(t => t.name));
  });
  it('counts Choice Scarf in speed', () => {
    const chomp = r.threats.find(t => t.name === 'Garchomp');
    assert.equal(chomp.item, 'Choice Scarf');
    assert.equal(chomp.speed, Math.floor(169 * 1.5));
  });
  it('never reports an OHKO on a Focus Sash holder', () => {
    const whims = r.threats.find(t => t.name === 'Whimsicott');
    for (const a of whims.answers) assert.ok(a.maxPct < 100);
  });
  it('applies sun from a Mega\'s own Drought, even when the paste lists Blaze', () => {
    const heatWave = buildMetaReport(
      parseSets('Charizard-Mega-Y @ Charizardite Y\nAbility: Blaze\nEVs: 2 HP / 32 SpA / 32 Spe\nTimid Nature\n- Heat Wave'),
      chaos, { top: 3 },
    ).threats.find(t => t.name === 'Garchomp').answers[0];

    const gen = Generations.get(9);
    const evs = { hp: 16, spa: 252, spe: 252 };
    const dry = calculate(gen,
      new Pokemon(gen, 'Charizard-Mega-Y', { level: 50, nature: 'Timid', evs, ability: 'Blaze' }),
      new Pokemon(gen, 'Garchomp', { level: 50, nature: 'Jolly', evs: { hp: 16, atk: 252, spe: 252 }, item: 'Choice Scarf' }),
      new Move(gen, 'Heat Wave'), new Field({ gameType: 'Doubles' }));
    const dryMax = dry.damage[dry.damage.length - 1] / dry.defender.stats.hp * 100;
    assert.ok(heatWave.maxPct > dryMax * 1.3, `${heatWave.maxPct} should be about 1.5x ${dryMax}`);
  });
  it('flags speed control and Fake Out carried by top-usage Pokémon', () => {
    assert.deepEqual(r.notableMoves.Tailwind, ['Whimsicott']);
    assert.deepEqual(r.notableMoves['Fake Out'], ['Incineroar']);
  });
  it('judges answers on the median roll by default', () => {
    assert.equal(r.rolls, 'likely');
    for (const t of r.threats) for (const a of t.answers)
      assert.equal(a.quality, answerQuality({ out: a.medPct, taken: a.takesMedPct, outspeeds: a.outspeeds }), `${a.mon} vs ${t.name}`);
  });
  it('judges your lowest roll against their highest with rolls: strict', () => {
    const strict = buildMetaReport(team, chaos, { top: 3, rolls: 'strict' });
    assert.equal(strict.rolls, 'strict');
    for (const t of strict.threats) for (const a of t.answers)
      assert.equal(a.quality, answerQuality({ out: a.minPct, taken: a.takesMaxPct, outspeeds: a.outspeeds }), `${a.mon} vs ${t.name}`);
    assert.throws(() => buildMetaReport(team, chaos, { top: 3, rolls: 'maybe' }), /rolls must be/);
  });
  it('labels every OHKO as guaranteed, likely or possible, with its chance', () => {
    for (const t of r.threats) {
      for (const a of t.answers) {
        assert.ok(a.minPct <= a.medPct && a.medPct <= a.maxPct);
        if (a.takesKo === 'guaranteed') assert.ok(a.takesMinPct >= 100);
        if (a.takesKo === 'possible') assert.ok(a.takesMaxPct >= 100 && a.takesMedPct < 100);
        if (a.takesKo === null) assert.ok(a.takesMaxPct < 100);
      }
      assert.deepEqual(t.ohkos.map(o => o.name), t.answers.filter(a => a.takesKo).sort((x, y) => (x.takesKo === y.takesKo ? y.takesKoChance - x.takesKoChance : 0)).map(a => a.mon).filter(n => t.ohkos.some(o => o.name === n)));
      for (const o of t.ohkos) assert.ok(['guaranteed', 'likely', 'possible'].includes(o.ko));
    }
  });
  it('matches a direct calc for one matchup', () => {
    const gen = Generations.get(9);
    const result = calculate(gen,
      new Pokemon(gen, 'Basculegion', { level: 50, nature: 'Adamant', ability: 'Adaptability', item: 'Mystic Water', evs: { hp: 16, atk: 252, spe: 252 } }),
      new Pokemon(gen, 'Incineroar', { level: 50, nature: 'Careful', item: 'Sitrus Berry', evs: { hp: 252, def: 102, spd: 165 } }),
      new Move(gen, 'Wave Crash'), new Field({ gameType: 'Doubles' }));
    const hp = result.defender.stats.hp;
    const row = r.threats.find(t => t.name === 'Incineroar').answers.find(a => a.mon === 'Basculegion');
    assert.equal(row.move, 'Wave Crash');
    assert.equal(row.minPct, Math.round(result.damage[0] / hp * 1000) / 10);
    assert.equal(row.maxPct, Math.round(result.damage[15] / hp * 1000) / 10);
  });
  it('rejects a top that is not a positive whole number', () => {
    assert.throws(() => buildMetaReport(team, chaos, { top: NaN }), /top must be/);
    assert.throws(() => buildMetaReport(team, chaos, { top: 0 }), /top must be/);
  });
});

describe('buildMetaReport — Megas and missing species', () => {
  it('treats a base species holding its stone as the Mega', () => {
    const megaPaste = 'Charizard-Mega-Y @ Charizardite Y\nAbility: Blaze\nEVs: 2 HP / 32 SpA / 32 Spe\nTimid Nature\n- Heat Wave';
    const asMega = buildMetaReport(parseSets(megaPaste), chaos, { top: 3 });
    const asBase = buildMetaReport(parseSets(megaPaste.replace('Charizard-Mega-Y @', 'Zard (Charizard) (F) @')), chaos, { top: 3 });
    assert.deepEqual(asBase.megas, ['Charizard-Mega-Y']);
    assert.deepEqual(asBase.threats.map(t => t.answers[0].maxPct), asMega.threats.map(t => t.answers[0].maxPct));
    assert.equal(asBase.team[0].speed, asMega.team[0].speed);
  });
  it('lists opponents the calc cannot build instead of dropping them silently', () => {
    const withUnknown = { ...chaos, data: { ...chaos.data, Fakemon: { usage: 0.5, Moves: { tackle: 1 }, Spreads: {}, Items: {} } } };
    const r = buildMetaReport(team, withUnknown, { top: 3 });
    assert.deepEqual(r.skipped.map(s => s.name), ['Fakemon']);
    assert.equal(r.skipped[0].usagePct, 50);
    assert.equal(r.top, 2);
    assert.ok(!r.threats.some(t => t.name === 'Fakemon'));
  });
  it('builds Aegislash through the site\'s forme alias', () => {
    const withAegi = { ...chaos, data: { Aegislash: { usage: 0.5, Moves: { shadowball: 9 }, Spreads: { 'Quiet:32/0/0/32/2/0': 5 }, Items: {} } } };
    const r = buildMetaReport(team, withAegi, { top: 1 });
    assert.deepEqual(r.skipped, []);
    assert.deepEqual(r.threats.map(t => t.name), ['Aegislash']);
  });
});

describe('likelyMoves', () => {
  const entry = { count: 100, Moves: { protect: 95, closecombat: 90, direclaw: 80, rockslide: 24, throatchop: 10 } };
  it('keeps only moves on at least a quarter of the sets', () => {
    assert.deepEqual(likelyMoves(entry).map(m => m.name), ['Protect', 'Close Combat', 'Dire Claw']);
    assert.equal(likelyMoves(entry)[1].share, 0.9);
  });
  it('always keeps one damaging move', () => {
    const support = { count: 100, Moves: { protect: 95, tailwind: 90, moonblast: 20 } };
    assert.deepEqual(likelyMoves(support).map(m => m.name), ['Protect', 'Tailwind', 'Moonblast']);
  });
  it('uses the stored set count, or a lower bound for older files', () => {
    assert.equal(setCount(entry), 100);
    assert.equal(setCount({ Moves: { a: 40, b: 40, c: 40, d: 40 }, Items: { x: 30, y: 20 }, Spreads: { s: 10 } }), 50);
  });
});

describe('extra opponents', () => {
  const EXTRA = `# guesses for a regulation with no usage stats yet
Heatran @ Shuca Berry
Weight: 15%
Ability: Flash Fire
EVs: 32 HP / 32 SpA / 2 SpD
Modest Nature
- Heat Wave
- Earth Power
- Protect

Latios @ Latiosite
Weight: 8
Ability: Levitate
EVs: 2 HP / 32 SpA / 32 Spe
Timid Nature
- Draco Meteor
- Protect`;

  it('reads sets with their weights and skips comments', () => {
    const extra = parseWeightedSets(EXTRA);
    assert.deepEqual(extra.map(e => [e.set.name, e.usage]), [['Heatran', 0.15], ['Latios', 0.08]]);
    assert.deepEqual(extra[0].set.moves, ['Heat Wave', 'Earth Power', 'Protect']);
    assert.equal(extra[0].set.evs.spa, 32);
  });
  it('requires a weight on every set, within 0–100%', () => {
    assert.throws(() => parseWeightedSets('Heatran\nAbility: Flash Fire\n- Protect'), /no "Weight: N%" line/);
    assert.throws(() => parseWeightedSets('Heatran\nWeight: 0%\n- Protect'), /above 0%/);
    assert.throws(() => parseWeightedSets('Heatran\nWeight: 120%\n- Protect'), /at most 100%/);
  });
  it('tests them alongside the top N, at their assumed usage', () => {
    const r = buildMetaReport(team, chaos, { top: 3, extra: parseWeightedSets(EXTRA) });
    assert.equal(r.top, 3);
    assert.equal(r.extra, 2);
    assert.deepEqual(r.threats.map(t => [t.name, t.source]), [
      ['Incineroar', 'usage'], ['Whimsicott', 'usage'], ['Garchomp', 'usage'],
      ['Heatran', 'extra'], ['Latios-Mega', 'extra'],
    ]);
    const heatran = r.threats.find(t => t.name === 'Heatran');
    assert.equal(heatran.usagePct, 15);
    assert.deepEqual(heatran.moves.map(m => m.move), ['Heat Wave', 'Earth Power', 'Protect']);
  });
  it('weights the score by the assumed usage', () => {
    const extraOnly = buildMetaReport(team, chaos, { top: 0, extra: parseWeightedSets(EXTRA) });
    assert.equal(extraOnly.top, 0);
    const { covered, thin, unanswered } = extraOnly.usageShare;
    const pts = s => ({ covered: 1, thin: 0.5, unanswered: 0 })[s];
    const expected = Math.round(100 * extraOnly.threats.reduce((sum, t) => sum + pts(t.status) * t.usagePct, 0) / 23);
    assert.equal(extraOnly.roughScore.teamScore, expected);
    assert.ok(Math.abs(covered + thin + unanswered - 100) < 0.3);
  });
  it('allows top 0 only when there are extras', () => {
    assert.throws(() => buildMetaReport(team, chaos, { top: 0 }), /at least 1/);
  });
});

describe('opponent abilities', () => {
  const sylveon = ability => ({
    info: { metagame: 'test' },
    data: { Sylveon: { usage: 0.2, count: 100, Moves: { hypervoice: 90 }, Spreads: { 'Modest:32/0/0/32/2/0': 5 }, Items: {}, ...(ability ? { Abilities: ability } : {}) } },
  });
  const mine = parseSets('Garchomp\nAbility: Rough Skin\nEVs: 32 HP / 32 Atk / 2 Spe\nAdamant Nature\n- Earthquake');

  it('uses the most common ability when the data has abilities', () => {
    const withData = buildMetaReport(mine, sylveon({ pixilate: 95, cutecharm: 5 }), { top: 1 }).threats[0];
    const without  = buildMetaReport(mine, sylveon(null), { top: 1 }).threats[0];
    assert.equal(withData.ability, 'Pixilate');
    assert.equal(without.ability, 'Cute Charm');
    assert.ok(withData.answers[0].takesMaxPct > without.answers[0].takesMaxPct * 1.5, 'Pixilate Hyper Voice hits far harder');
  });
  it('keeps a Mega\'s own ability even when the data lists its pre-Mega one', () => {
    assert.equal(usualAbility('Raichu-Mega-Y', { Abilities: { lightningrod: 10 } }), 'No Guard');
    assert.equal(usualAbility('Pelipper', { Abilities: { keeneye: 1, drizzle: 99 } }), 'Drizzle');
  });
  it('uses Showdown\'s ability for Champions Megas the calc has placeholders for', () => {
    // @smogon/calc 0.11 says Flower Veil and Surge Surfer.
    assert.equal(megaAbility('Floette-Mega'), 'Fairy Aura');
    assert.equal(megaAbility('Raichu-Mega-Y'), 'No Guard');
    assert.equal(megaAbility('Charizard-Mega-Y'), 'Drought');
    const r = buildMetaReport(parseSets('Floette-Eternal @ Floettite\nAbility: Flower Veil\nEVs: 2 HP / 32 SpA / 32 Spe\nTimid Nature\n- Moonblast'), chaos, { top: 1 });
    assert.deepEqual(r.megas, ['Floette-Mega']);
    const froslass = { info: {}, data: { 'Froslass-Mega': { usage: 0.2, count: 10, Moves: { blizzard: 9 }, Spreads: { 'Timid:2/0/0/32/0/32': 5 }, Items: { froslassite: 5 } } } };
    assert.equal(buildMetaReport(team, froslass, { top: 1 }).threats[0].ability, 'Snow Warning');
  });
});

describe('koLabel', () => {
  it('names how sure a KO is', () => {
    assert.equal(koLabel(1), 'guaranteed');
    assert.equal(koLabel(0.5), 'likely');
    assert.equal(koLabel(0.0625), 'possible');
    assert.equal(koLabel(0), null);
  });
});

describe('hits from uncommon moves', () => {
  const chomp = {
    info: {}, data: { Garchomp: { usage: 0.3, count: 100, Moves: { dragonclaw: 90, rockslide: 30 }, Spreads: { 'Adamant:2/32/0/0/0/32': 5 }, Items: { lifeorb: 5 } } },
  };
  const zard = parseSets('Charizard-Mega-Y @ Charizardite Y\nAbility: Drought\nEVs: 2 HP / 32 SpA / 32 Spe\nTimid Nature\n- Heat Wave');
  it('flags a KO that needs a move on under half the opponent\'s sets', () => {
    const t = buildMetaReport(zard, chomp, { top: 1 }).threats[0];
    const a = t.answers[0];
    assert.equal(a.takesMove, 'Rock Slide');
    assert.equal(a.takesMovePct, 30);
    assert.equal(a.takesMoveUncommon, true);
    for (const o of t.ohkos) assert.deepEqual([o.move, o.movePct, o.uncommonMove], ['Rock Slide', 30, true]);
  });
});

describe('teams with two Megas', () => {
  const twoMegas = parseSets(`Charizard @ Charizardite Y
Ability: Blaze
EVs: 2 HP / 32 SpA / 32 Spe
Timid Nature
- Heat Wave
- Solar Beam

Blastoise-Mega @ Blastoisinite
Ability: Mega Launcher
EVs: 2 HP / 32 SpA / 32 Spe
Modest Nature
- Water Pulse
- Dark Pulse

Garchomp @ Life Orb
Ability: Rough Skin
EVs: 2 HP / 32 Atk / 32 Spe
Jolly Nature
- Earthquake
- Dragon Claw`);

  it('scores one scenario per Mega and leads with the best', () => {
    const r = buildMetaReport(twoMegas, chaos, { top: 3 });
    assert.equal(r.megaRule, 'evolve');
    assert.deepEqual(r.megaScenarios.map(s => s.mega), ['Charizard-Mega-Y', 'Blastoise-Mega']);
    assert.equal(r.roughScore.teamScore, Math.max(...r.megaScenarios.map(s => s.teamScore)));
    assert.equal(r.playsMega, r.megaScenarios.find(s => s.teamScore === r.roughScore.teamScore).mega);
    for (const t of r.threats) assert.ok(Array.isArray(t.betterWith));
  });
  it('counts the other Megas as base formes (evolve) or not at all (bring)', () => {
    const evolve = buildMetaReport(twoMegas, chaos, { top: 3, megaRule: 'evolve' });
    const bring  = buildMetaReport(twoMegas, chaos, { top: 3, megaRule: 'bring' });
    // A base forme can only add answers.
    for (let i = 0; i < 2; i++) assert.ok(evolve.megaScenarios[i].teamScore >= bring.megaScenarios[i].teamScore);
    assert.equal(bring.megaRule, 'bring');
    assert.throws(() => buildMetaReport(twoMegas, chaos, { top: 3, megaRule: 'any' }), /megaRule/);
  });
  it('leaves one-Mega teams as they were', () => {
    const r = buildMetaReport(team, chaos, { top: 3 });
    assert.equal(r.megaScenarios, null);
    assert.equal(r.playsMega, null);
    assert.ok(!('betterWith' in r.threats[0]));
  });
});

describe('facts first', () => {
  const r = buildMetaReport(team, chaos, { top: 3 });
  it('leads with unanswered and thin opponents, big threats and speed', () => {
    assert.deepEqual(Object.keys(r).slice(0, 7), ['format', 'rolls', 'battles', 'top', 'extra', 'skipped', 'summary']);
    const { summary } = r;
    assert.deepEqual(summary.unanswered.map(u => u.name), r.threats.filter(t => t.status === 'unanswered').map(t => t.name));
    for (const t of summary.thin) assert.equal(t.answeredBy.length > 0, true);
    for (const b of summary.bigThreats) {
      assert.ok(b.ohkos.length >= 2);
      for (const o of b.ohkos) assert.ok(['guaranteed', 'likely'].includes(o.ko));
    }
    assert.deepEqual(summary.ohkoTable.map(x => x.name), r.team.map(m => m.name));
    assert.deepEqual(summary.speed.yours.map(x => x.name), r.team.map(m => m.name));
    for (const f of summary.speed.fasterThanAll) assert.ok(r.team.every(m => m.speed <= f.speed));
  });
  it('keeps the team score last, labeled as a weak tiebreaker', () => {
    assert.equal(Object.keys(r).at(-1), 'roughScore');
    assert.equal(r.teamScore, undefined);
    assert.match(r.roughScore.note, /tiebreaker.*weakly/);
  });
});

describe('opponent spreads', () => {
  // Tournament data: its spreads borrowed from a Smogon file or guessed.
  const grimm = {
    usage: 0.3, count: 10, Moves: { spiritbreak: 9, playrough: 6 }, Items: { lightclay: 10 }, Abilities: { prankster: 10 },
    Spreads: { 'Careful:32/0/19/0/15/0': 5, 'Impish:32/0/32/0/2/0': 4 },
    SpreadSources: { 'Careful:32/0/19/0/15/0': 'gen9championsvgc2026regmcbo3', 'Impish:32/0/32/0/2/0': 'guess' },
  };
  const file = { info: { metagame: 'limitlessvgc2026regmd' }, data: { Grimmsnarl: grimm } };
  const [eleki] = parseSets(`Regieleki @ Choice Specs
Ability: Transistor
EVs: 32 SpA / 32 Spe
Modest Nature
- Thunderbolt`);

  // Ground truth straight from the calc: the calc page's archetypes, with Grimmsnarl's item and ability.
  const gen = Generations.get(9);
  const calcPct = (atk, def, move) => {
    const r = calculate(gen, atk, def, new Move(gen, move), new Field({ gameType: 'Doubles' }));
    const d = r.damage.flat ? r.damage.flat() : [r.damage];
    return [Math.min(...d), Math.max(...d)].map(x => Math.round(1000 * x / def.stats.hp) / 10);
  };
  const grimmAs = (nature, evs) => new Pokemon(gen, 'Grimmsnarl', { level: 50, nature, evs, item: 'Light Clay', ability: 'Prankster' });
  const elekiMon = new Pokemon(gen, 'Regieleki', { level: 50, nature: 'Modest', evs: { spa: 252, spe: 252 }, item: 'Choice Specs', ability: 'Transistor' });

  it('lists the source of each spread, and labels it', () => {
    const list = spreadList(grimm, 'ignored');
    assert.deepEqual(list.map(x => [x.spread, x.share, x.source]), [
      ['Careful:32/0/19/0/15/0', 0.5, 'gen9championsvgc2026regmcbo3'],
      ['Impish:32/0/32/0/2/0', 0.4, 'guess'],
    ]);
    assert.equal(spreadList({ count: 5, Spreads: { 'Timid:0/0/0/32/0/32': 5 } }, 'smogonfile')[0].source, 'smogonfile');
    assert.equal(spreadSourceLabel('gen9championsvgc2026regmcbo3'), 'VGC 2026 Reg MC Bo3');
    assert.equal(spreadSourceLabel('guess'), 'guessed from its nature');
    assert.equal(spreadText({ nature: 'Careful', evs: { hp: 32, def: 19, spd: 15 } }), 'Careful 32 HP / 19 Def / 15 SpD');
  });

  it('ranges your hit from its max-SpD spread to no bulk, as the calc page does', () => {
    const { opponents } = prepareMeta(file, { top: 1 });
    const [row] = answerRow(prepareSet(eleki), opponents);
    const calm = calcPct(elekiMon, grimmAs('Calm', { hp: 252, spd: 252 }), 'Thunderbolt');
    const none = calcPct(elekiMon, grimmAs('Serious', {}), 'Thunderbolt');
    assert.equal(row.bounds.out.minPct, calm[0]);
    assert.equal(row.bounds.out.maxPct, none[1]);
    assert.ok(row.bounds.out.minPct <= row.minPct && row.maxPct <= row.bounds.out.maxPct);
  });

  it('ranges its hit from no offense to max Atk', () => {
    const { opponents } = prepareMeta(file, { top: 1 });
    const [row] = answerRow(prepareSet(eleki), opponents);
    const elekiDef = new Pokemon(gen, 'Regieleki', { level: 50, nature: 'Modest', evs: { spa: 252, spe: 252 }, item: 'Choice Specs', ability: 'Transistor' });
    const strongest = Math.max(...['Spirit Break', 'Play Rough'].map(m => calcPct(grimmAs('Adamant', { atk: 252 }), elekiDef, m)[1]));
    assert.equal(row.bounds.taken.maxPct, strongest);
    assert.ok(row.bounds.taken.minPct <= row.takesMinPct);
  });

  it('says when an OHKO holds at one end of the range and not the other', () => {
    const { opponents } = prepareMeta(file, { top: 1 });
    const [row] = answerRow(prepareSet(eleki), opponents);
    const x = row.bounds.out;
    assert.equal(row.bounds.spreadSensitive.out, (x.koChanceMin >= 50) !== (x.koChanceMax >= 50));
    const r = buildMetaReport([eleki], file, { top: 1 });
    assert.equal(r.summary.spreadSensitive.some(s => s.attacker === 'Regieleki'), row.bounds.spreadSensitive.out);
  });

  it('gives the speed range and the source of the spread it is judged on', () => {
    const r = buildMetaReport([eleki], file, { top: 1 });
    const t = r.threats[0];
    assert.deepEqual(t.speedRange, { min: grimmAs('Serious', {}).stats.spe, max: grimmAs('Jolly', { spe: 252 }).stats.spe });
    assert.deepEqual(t.spreadSource, { source: 'gen9championsvgc2026regmcbo3', sourceLabel: 'VGC 2026 Reg MC Bo3', sharePct: 50 });
  });

  it('a move meets the defense it hits: Psyshock the max-Def spread', () => {
    const [psy] = parseSets(`Alakazam
Ability: Magic Guard
EVs: 32 SpA / 32 Spe
Timid Nature
- Psyshock`);
    const { opponents } = prepareMeta(file, { top: 1 });
    const [row] = answerRow(prepareSet(psy), opponents);
    const zam = new Pokemon(gen, 'Alakazam', { level: 50, nature: 'Timid', evs: { spa: 252, spe: 252 }, ability: 'Magic Guard' });
    assert.equal(row.bounds.out.minPct, calcPct(zam, grimmAs('Bold', { hp: 252, def: 252 }), 'Psyshock')[0]);
  });

  it('is skipped on request, and for extras (their sets are exact)', () => {
    const { opponents } = prepareMeta(file, { top: 1 });
    assert.equal(answerRow(prepareSet(eleki), opponents, 'likely', { bounds: false })[0].bounds, null);
    const [set] = parseSets(`Grimmsnarl @ Light Clay
EVs: 32 HP / 32 SpD
Careful Nature
- Spirit Break`);
    const r = buildMetaReport(team, chaos, { top: 0, extra: [{ set, usage: 0.1 }] });
    assert.equal(r.threats[0].answers[0].bounds, null);
    assert.equal(r.threats[0].spreadSource.source, 'extra');
  });
});

describe('base formes of Megas (asBase)', () => {
  const one = text => parseSets(text)[0];

  it("keeps a paste's ability the calc's partial list leaves out: Scizor's Technician", () => {
    // @smogon/calc 0.11 lists Scizor with only Swarm.
    const set = one(`Scizor @ Life Orb
Ability: Technician
EVs: 32 HP / 32 Atk
Adamant Nature
- Bullet Punch`);
    const you = prepareSet(set, { asBase: true });
    assert.equal(you.name, 'Scizor');
    assert.equal(you.pokemon.ability, 'Technician');
  });

  it("keeps Technician on Scizor holding its stone, from Showdown's full list", () => {
    const set = one(`Scizor @ Scizorite
Ability: Technician
- Bullet Punch`);
    const you = prepareSet(set, { asBase: true });
    assert.equal(you.name, 'Scizor');
    assert.equal(you.pokemon.ability, 'Technician');
    assert.equal(prepareSet(set).name, 'Scizor-Mega');
  });

  it("still gives a Mega's own ability back as a base ability", () => {
    const lucario = prepareSet(one(`Lucario-Mega @ Lucarionite
Ability: Adaptability
- Close Combat`), { asBase: true });
    assert.equal(lucario.name, 'Lucario');
    assert.equal(lucario.pokemon.ability, 'Steadfast');
    const zard = prepareSet(one(`Charizard-Mega-Y @ Charizardite Y
Ability: Drought
- Heat Wave`), { asBase: true });
    assert.equal(zard.name, 'Charizard');
    assert.equal(zard.pokemon.ability, 'Blaze');
  });

  it("drops an ability Showdown's full list rules out", () => {
    const you = prepareSet(one(`Scizor @ Scizorite
Ability: Levitate
- Bullet Punch`), { asBase: true });
    assert.equal(you.pokemon.ability, 'Swarm');
  });
});
