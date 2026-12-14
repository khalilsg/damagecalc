/**
 * src/metaReport.js
 *
 * Team-versus-metagame report: runs a team against the most-used Pokémon in a
 * chaos usage file and says which of them the team answers, which it doesn't,
 * and where it stands on speed. Pure (no network, no DOM) — the CLI in
 * cli/team-report.js feeds it chaos data read from disk.
 *
 * Built on the Lead Selector's damage primitives (src/leadSelector/score.js),
 * so a single calc agrees with that tab. Modeling limits:
 *   - each opponent's answers are judged on its most-used spread and item, with
 *     its most-used ability when the data has abilities (a Mega always has its
 *     Mega ability), else the calc's default. Damage is also run against each of
 *     its other common spreads (up to SPREADS_MAX, each on at least
 *     SPREAD_SHARE_MIN of its sets): acrossSpreads gives the range and a
 *     share-weighted KO chance, and every spread says where it came from.
 *     Tournament lists have no stat points, so their spreads are borrowed from
 *     Smogon files of earlier regulations by nature, or guessed
 *   - each opponent carries only the moves seen on at least MOVE_SHARE_MIN of
 *     its sets (the Lead Selector tab still uses its 8 most-used moves)
 *   - damage is the best single move, at full HP, with no Protect, redirection,
 *     Intimidate, Helping Hand, screens or stat stages
 *   - weather is applied only when the attacker's own ability sets it
 *   - Focus Sash is honored (a holder is never OHKOed); other defensive items
 *     and abilities are whatever @smogon/calc applies on its own
 *   - answers are judged on the likely outcome by default (rolls: 'likely':
 *     median roll, KO when at least half the rolls KO) or, with rolls:
 *     'strict', on your lowest roll against their highest
 *
 * Public API:
 *   buildMetaReport(yourSets, chaosData, { top, extra }) → MetaReport
 *   parseWeightedSets(text) → [{ set, usage }]   (the --extra file format)
 * Building blocks (used by src/candidates.js to avoid recomputing the team):
 *   prepareSet(set) → one of your Pokémon, ready to calc
 *   prepareMeta(chaosData, { top, extra }) → { opponents, skipped, fromUsage, fromExtra }
 *   answerRow(you, opponents) → that Pokémon's answer to each opponent
 *   statusesFor(rows) → each opponent's status, given every member's row
 *   scoreStatuses(statuses, opponents) → { teamScore, share }
 */

import { Generations, Field } from '@smogon/calc';
import { resolveSpeciesName, resolveSpeciesExact, megaFormeFor } from './calcEngine.js';
import { getOpponentRep, parseSpread, KNOWN_FORMATS } from './leadSelector/chaos.js';
import { bestDamage, buildYourPokemon, buildOpponentPokemon, isMega } from './leadSelector/score.js';
import { parseSets } from './parser.js';
import { megaAbility, usualAbility } from './abilities.js';

export { megaAbility, usualAbility };

const gen = Generations.get(9);
const toId = s => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

const WEATHER_ABILITIES = {
  'Drought': 'Sun', 'Orichalcum Pulse': 'Sun', 'Desolate Land': 'Harsh Sunshine',
  'Drizzle': 'Rain', 'Primordial Sea': 'Heavy Rain',
  'Sand Stream': 'Sand', 'Snow Warning': 'Snow',
};

// Moves worth flagging when a top-usage Pokémon commonly carries them.
const NOTABLE_MOVES = {
  tailwind: 'Tailwind', trickroom: 'Trick Room', icywind: 'Icy Wind',
  electroweb: 'Electroweb', fakeout: 'Fake Out',
};

// Thresholds (percent of the target's HP)
const CHUNK = 50;    // "chunks": at least half, so a 2HKO
const KO    = 100;   // "OHKO"

/** An opponent is assumed to carry a move only if at least this share of its sets do. */
export const MOVE_SHARE_MIN = 0.25;
/** Below this share, a hit is flagged as relying on an uncommon move. */
export const MOVE_SHARE_COMMON = 0.5;

/** Damage is also run against up to this many of an opponent's spreads… */
export const SPREADS_MAX = 5;
/** …each on at least this share of its sets. */
export const SPREAD_SHARE_MIN = 0.05;

export const STATUS_POINTS = { covered: 1, thin: 0.5, unanswered: 0 };

/** Said wherever the team score appears. */
export const SCORE_NOTE = 'Rough tiebreaker: a usage-weighted count of covered (1) and thin (0.5) opponents. On held-out Reg M-D tournament teams it tracked win rate only weakly (Spearman 0.12; top quartile won 52%, bottom 46%), so read the unanswered and thin opponents first.';

const round1 = n => Math.round(n * 10) / 10;
const sum = obj => Object.values(obj ?? {}).reduce((s, v) => s + v, 0);

/** The weather an ability sets on entry ("Sun", "Rain", …), or undefined. */
export function weatherFor(ability) {
  return WEATHER_ABILITIES[ability];
}

function fieldFor(attacker) {
  const weather = WEATHER_ABILITIES[attacker.ability];
  return new Field({ gameType: 'Doubles', ...(weather ? { weather } : {}) });
}

function effectiveSpeed(pokemon) {
  return Math.floor(pokemon.stats.spe * (pokemon.item === 'Choice Scarf' ? 1.5 : 1));
}

/** A full-HP Focus Sash holder survives any single hit. */
function sashCap(hit, defender) {
  if (defender.item !== 'Focus Sash' || hit.pct < KO) return hit;
  return { ...hit, pct: 99.9, minPct: Math.min(hit.minPct, 99.9), medPct: Math.min(hit.medPct, 99.9), koChance: 0 };
}

/**
 * How sure a KO is, from the share of damage rolls that KO:
 * guaranteed (all), likely (at least half), possible (some), or null.
 */
export function koLabel(chance) {
  if (!(chance > 0)) return null;
  if (chance >= 1 - 1e-9) return 'guaranteed';
  return chance >= 0.5 ? 'likely' : 'possible';
}

/** Roll rules: which damage figure the answer rules read, for each side. */
export const ROLL_RULES = {
  likely: { out: 'medPct', taken: 'medPct' },   // what usually happens (default)
  strict: { out: 'minPct', taken: 'pct' },      // your lowest roll against their highest
};

/**
 * A usage entry's spreads with where each came from: [{ spread, share, source }],
 * most-used first, share of all its sets (0–1). Smogon files: every spread is
 * from the file itself (`fileId`). Limitless files: SpreadSources names the
 * Smogon file each was borrowed from, or 'guess'.
 */
export function spreadList(entry, fileId = null) {
  const all = Object.entries(entry?.Spreads ?? {}).sort((a, b) => b[1] - a[1]);
  const n = setCount(entry);
  return all.map(([spread, v]) => ({
    spread, share: Math.min(1, v / n),
    source: entry.SpreadSources ? (entry.SpreadSources[spread] ?? 'unknown') : fileId,
  }));
}

/** "gen9championsvgc2026regmcbo3" → "VGC 2026 Reg MC Bo3"; 'guess' → "guessed from its nature". */
export function spreadSourceLabel(source) {
  if (source === 'guess') return 'guessed from its nature';
  if (!source || source === 'unknown') return 'source unknown';
  return KNOWN_FORMATS.find(f => f.prefix === source)?.label ?? source;
}

/** Points to a short form: "Careful 32 HP / 19 Def / 15 SpD". */
export function spreadText({ nature, evs }) {
  const labels = { hp: 'HP', atk: 'Atk', def: 'Def', spa: 'SpA', spd: 'SpD', spe: 'Spe' };
  const pts = Object.entries(labels).filter(([k]) => evs?.[k]).map(([k, l]) => `${evs[k]} ${l}`).join(' / ');
  return `${nature}${pts ? ` ${pts}` : ''}`;
}

/** chaos move ids ("closecombat") → display names the calc understands. */
function moveName(id) {
  return gen.moves.get(toId(id))?.name ?? id;
}

/**
 * How many sets a chaos entry stands for. Files written by
 * scripts/update-chaos.js since it started keeping `count` have it exactly;
 * older trimmed files only allow a lower bound (each set has one item and
 * four moves), which makes move shares come out a little high.
 */
export function setCount(entry) {
  if (entry.count) return entry.count;
  const moves = Object.values(entry.Moves ?? {});
  return Math.max(sum(entry.Items), sum(entry.Spreads), sum(entry.Moves) / 4, ...moves, 1);
}

/**
 * The moves assumed on an opponent: those on at least `minShare` of its sets,
 * most-used first. If that leaves no damaging move, its most-used damaging move.
 * @returns {{ name: string, share: number }[]}
 */
export function likelyMoves(entry, minShare = MOVE_SHARE_MIN) {
  const total = setCount(entry);
  const all = Object.entries(entry.Moves ?? {})
    .sort((a, b) => b[1] - a[1])
    .map(([id, n]) => ({ name: moveName(id), share: Math.min(1, n / total) }))
    .filter(m => m.name);
  const kept = all.filter(m => m.share >= minShare);
  const damaging = m => (gen.moves.get(toId(m.name))?.basePower ?? 0) > 0;
  if (!kept.some(damaging)) {
    const firstHit = all.find(damaging);
    if (firstHit) kept.push(firstHit);
  }
  return kept;
}

/**
 * How well one of your Pokémon handles one opponent.
 * `out` is your lowest damage roll; `taken` is their highest.
 *   strong — OHKOs it and either moves first or survives its hit,
 *            or chunks it (≥50%) while taking under 50% back
 *   ok     — chunks it and survives its hit
 *   none   — anything else
 */
export function answerQuality({ out, taken, outspeeds }) {
  if (out >= KO && (outspeeds || taken < KO)) return 'strong';
  if (out >= CHUNK && taken < CHUNK) return 'strong';
  if (out >= CHUNK && taken < KO) return 'ok';
  return 'none';
}

/** covered: two answers, at least one strong. thin: any answer. unanswered: none. */
export function threatStatus(qualities) {
  const strong = qualities.filter(q => q === 'strong').length;
  const ok     = qualities.filter(q => q === 'ok').length;
  if (strong >= 2 || (strong >= 1 && ok >= 1)) return 'covered';
  if (strong + ok >= 1) return 'thin';
  return 'unanswered';
}

/**
 * One of your sets, ready to calc. A base species holding its own Mega Stone
 * (Showdown's export form) is treated as the Mega, with the Mega's ability.
 */
export function prepareSet(set, { asBase = false } = {}) {
  let name = resolveSpeciesName(set.name);
  if (asBase) {
    // The Mega's base forme, still holding its stone, with a base ability.
    const base = isMega(name) ? gen.species.get(toId(name))?.baseSpecies ?? name : name;
    const baseAbilities = Object.values(gen.species.get(toId(base))?.abilities ?? {});
    const ability = baseAbilities.includes(set.ability) ? set.ability : baseAbilities[0];
    const pokemon = buildYourPokemon({ ...set, ability }, base);
    return { name: base, pokemon, moves: (set.moves ?? []).filter(Boolean), speed: effectiveSpeed(pokemon), field: fieldFor(pokemon) };
  }
  const mega = isMega(name) ? null : megaFormeFor(name, set.item);
  if (mega) name = mega;
  // A Mega's paste often lists its pre-Mega ability; in battle it has the Mega's.
  const ability = isMega(name) ? megaAbility(name) ?? set.ability : set.ability;
  const pokemon = buildYourPokemon({ ...set, ability }, name);
  return { name, pokemon, moves: (set.moves ?? []).filter(Boolean), speed: effectiveSpeed(pokemon), field: fieldFor(pokemon) };
}

/**
 * Read a file of extra opponents: Showdown-paste sets, each with a
 * `Weight: 15%` line giving the share of teams assumed to use it (the same
 * scale as a chaos file's usage). Lines starting with # are comments.
 * @returns {{ set: object, usage: number }[]}  usage as a fraction (0.15)
 */
export function parseWeightedSets(text) {
  const blocks = String(text).split('\n').filter(l => !/^\s*#/.test(l)).join('\n').trim().split(/\n\s*\n/).filter(b => b.trim());
  return blocks.map((block, i) => {
    const m = block.match(/^\s*Weight:\s*([\d.]+)\s*%?\s*$/mi);
    const head = block.trim().split('\n')[0].trim();
    if (!m) throw new Error(`Extra opponent ${i + 1} (${head}) has no "Weight: N%" line.`);
    const pct = Number(m[1]);
    if (!(pct > 0 && pct <= 100)) throw new Error(`Extra opponent ${i + 1} (${head}): weight must be above 0% and at most 100% (got ${m[1]}).`);
    const [set] = parseSets(block.replace(m[0], '').replace(/\n\s*\n/g, '\n'));
    return { set, usage: pct / 100 };
  });
}

/** Extra opponents from full sets: they carry exactly the moves listed. */
function prepareExtra(extra) {
  const opponents = [];
  const skipped = [];
  for (const { set, usage } of extra) {
    let you;
    try { you = prepareSet(set); } catch (e) {
      skipped.push({ name: set.name, usagePct: round1(usage * 100), reason: e.message, source: 'extra' });
      continue;
    }
    opponents.push({
      name: you.name, usage, item: set.item ?? null,
      spread: { nature: set.nature, evs: set.evs },
      pokemon: you.pokemon, moves: you.moves,
      spreads: [{ nature: set.nature, evs: set.evs, share: 1, source: 'extra', pokemon: you.pokemon, speed: you.speed }],
      moveShares: you.moves.map(move => ({ move, pct: 100 })),
      speed: you.speed, field: you.field, source: 'extra',
    });
  }
  return { opponents, skipped };
}

/** Top-N opponents from chaos data; ones the calc can't build go to `skipped`. */
function prepareOpponents(chaosData, top) {
  const opponents = [];
  const skipped = [];
  const ranked = Object.entries(chaosData.data)
    .sort((a, b) => (b[1].usage ?? 0) - (a[1].usage ?? 0))
    .slice(0, top);
  for (const [name, entry] of ranked) {
    const rep = getOpponentRep(chaosData, name);
    // Chaos names are exact Showdown names: never fuzzy-match them to something else.
    const calcName = resolveSpeciesExact(name);
    let pokemon;
    try {
      if (!calcName) throw new Error(`the damage calc has no species "${name}"`);
      pokemon = buildOpponentPokemon({ ...rep, name: calcName, ability: usualAbility(calcName, entry) });
    } catch (e) {
      skipped.push({ name, usagePct: round1(rep.usage * 100), reason: e.message, source: 'usage' });
      continue;
    }
    const moves = likelyMoves(entry);
    // The spread answers are judged on (rep's) first, then the other common ones.
    const listed = spreadList(entry, chaosData.info?.metagame ?? null);
    const repKey = Object.keys(entry.Spreads ?? {})[0];
    const first = listed.find(x => x.spread === repKey);
    const tested = first ? [first, ...listed.filter(x => x !== first && x.share >= SPREAD_SHARE_MIN)].slice(0, SPREADS_MAX) : [];
    const spreads = tested.map((x, i) => {
      const spread = parseSpread(x.spread);
      const variant = i === 0 ? pokemon : buildOpponentPokemon({ ...rep, spread, name: calcName, ability: pokemon.ability });
      return { ...spread, share: x.share, source: x.source, pokemon: variant, speed: effectiveSpeed(variant) };
    });
    opponents.push({
      ...rep, pokemon, spreads,
      moves: moves.map(m => m.name),
      moveShares: moves.map(m => ({ move: m.name, pct: round1(m.share * 100) })),
      speed: effectiveSpeed(pokemon), field: fieldFor(pokemon), source: 'usage',
    });
  }
  return { opponents, skipped };
}

/**
 * The opponents a team is tested against: the top N of a usage file plus any
 * extras. Throws on a bad `top` or when there are no opponents at all.
 */
export function prepareMeta(chaosData, { top = 40, extra = [] } = {}) {
  const minTop = extra.length ? 0 : 1;
  if (!Number.isInteger(top) || top < minTop) throw new Error(`top must be a whole number of at least ${minTop} (got ${top}).`);
  const fromUsage = top > 0 ? prepareOpponents(chaosData, top) : { opponents: [], skipped: [] };
  const fromExtra = prepareExtra(extra);
  const opponents = [...fromUsage.opponents, ...fromExtra.opponents];
  if (opponents.length === 0) throw new Error('No opponents to test against.');
  return {
    opponents,
    skipped: [...fromUsage.skipped, ...fromExtra.skipped],
    fromUsage: fromUsage.opponents.length,
    fromExtra: fromExtra.opponents.length,
  };
}

/**
 * Range over an opponent's spreads: lowest roll, highest roll, and the KO
 * chance weighted by each spread's share (with its lowest and highest).
 */
function rangeOver(hits, shares) {
  const w = shares.reduce((a, b) => a + b, 0) || 1;
  const ko = hits.map(h => h.koChance);
  return {
    minPct: round1(Math.min(...hits.map(h => h.minPct))),
    maxPct: round1(Math.max(...hits.map(h => h.pct))),
    koChance: round1(100 * hits.reduce((a, h, i) => a + h.koChance * shares[i], 0) / w),
    koChanceMin: round1(100 * Math.min(...ko)),
    koChanceMax: round1(100 * Math.max(...ko)),
  };
}

/**
 * One of your Pokémon against every opponent: one answer per opponent.
 * The answer is judged on the opponent's most-used spread; with `spreads`
 * (default), acrossSpreads also gives damage both ways over its other common
 * spreads, and spreadSensitive says whether it is an OHKO (at least half the
 * rolls) on some of them and not on others.
 * @param {'likely'|'strict'} [rolls='likely']  see ROLL_RULES
 */
export function answerRow(you, opponents, rolls = 'likely', { spreads = true } = {}) {
  const rule = ROLL_RULES[rolls];
  if (!rule) throw new Error(`rolls must be "likely" or "strict" (got "${rolls}").`);
  return opponents.map(opp => {
    const hit   = sashCap(bestDamage(you.pokemon, opp.pokemon, you.moves, you.field, 'median'), opp.pokemon);
    const taken = sashCap(bestDamage(opp.pokemon, you.pokemon, opp.moves, opp.field, 'median'), you.pokemon);
    const outspeeds = you.speed > opp.speed;
    let acrossSpreads = null;
    const variants = spreads ? opp.spreads ?? [] : [];
    if (variants.length > 1) {
      const shares = variants.map(v => v.share);
      const outs  = variants.map((v, i) => i === 0 ? hit : sashCap(bestDamage(you.pokemon, v.pokemon, you.moves, you.field, 'median'), v.pokemon));
      const takes = variants.map((v, i) => i === 0 ? taken : sashCap(bestDamage(v.pokemon, you.pokemon, opp.moves, opp.field, 'median'), you.pokemon));
      // The verdict the summary uses: an OHKO at least half the time, or not.
      const flips = hs => new Set(hs.map(h => h.koChance >= 0.5)).size > 1;
      acrossSpreads = {
        spreads: variants.length,
        coversPct: round1(100 * shares.reduce((a, b) => a + b, 0)),
        out: rangeOver(outs, shares),
        taken: rangeOver(takes, shares),
        outspeedsAll: variants.every(v => you.speed > v.speed),
        outspeedsNone: variants.every(v => you.speed <= v.speed),
        spreadSensitive: { out: flips(outs), taken: flips(takes) },
      };
    }
    return {
      mon: you.name,
      move: hit.moveName,
      minPct: round1(hit.minPct), medPct: round1(hit.medPct), maxPct: round1(hit.pct),
      ko: koLabel(hit.koChance), koChance: round1(hit.koChance * 100),
      takesMove: taken.moveName,
      takesMovePct: opp.moveShares?.find(m => m.move === taken.moveName)?.pct ?? null,
      takesMoveUncommon: (opp.moveShares?.find(m => m.move === taken.moveName)?.pct ?? 100) < MOVE_SHARE_COMMON * 100,
      takesMinPct: round1(taken.minPct), takesMedPct: round1(taken.medPct), takesMaxPct: round1(taken.pct),
      takesKo: koLabel(taken.koChance), takesKoChance: round1(taken.koChance * 100),
      outspeeds,
      quality: answerQuality({ out: hit[rule.out], taken: taken[rule.taken], outspeeds }),
      acrossSpreads,
    };
  });
}

/** Who a hit can OHKO, most certain first: [{ name, ko, chance, move, movePct, uncommonMove }] */
function koList(rows, nameOf, chanceOf, labelOf) {
  const order = { guaranteed: 0, likely: 1, possible: 2 };
  return rows.map((r, i) => ({ name: nameOf(r, i), ko: labelOf(r), chance: chanceOf(r),
      move: r.takesMove, movePct: r.takesMovePct, uncommonMove: r.takesMoveUncommon }))
    .filter(x => x.ko)
    .sort((a, b) => order[a.ko] - order[b.ko] || b.chance - a.chance);
}

/** Each opponent's status from every team member's row (rows[member][opponent]). */
export function statusesFor(rows, opponentCount = rows[0]?.length ?? 0) {
  return Array.from({ length: opponentCount }, (_, i) => threatStatus(rows.map(r => r[i].quality)));
}

/** Mega rules: what happens to the team's other Mega Stone holders in a game. */
export const MEGA_RULES = {
  evolve: 'one Mega Evolution per battle (Showdown): the others play as their base forme',
  bring: 'one Mega per bring: the others sit out',
};

/**
 * Score a team that may hold several Megas.
 * With at most one Mega, there is one scenario. With more, one scenario per
 * Mega as the one that Mega Evolves; the others play as their base forme
 * ('evolve') or sit out ('bring'). The best-scoring scenario leads; the
 * others are returned so callers can say what a different choice covers.
 *
 * @param {{ name, isMega, row, baseRow? }[]} members  baseRow needed for 'evolve' with 2+ Megas
 * @returns {{ best: Scenario, scenarios: Scenario[] }}
 *   Scenario = { mega: string|null, statuses: string[], teamScore, share }
 */
export function scoreWithMegas(members, opponents, megaRule = 'evolve') {
  if (!MEGA_RULES[megaRule]) throw new Error(`megaRule must be "evolve" or "bring" (got "${megaRule}").`);
  const megas = members.filter(m => m.isMega).map(m => m.name);
  const choices = megas.length > 1 ? megas : [megas[0] ?? null];
  const scenarios = choices.map(mega => {
    const rows = [];
    for (const m of members) {
      if (!m.isMega || m.name === mega || megas.length <= 1) rows.push(m.row);
      else if (megaRule === 'evolve') rows.push(m.baseRow);
      // 'bring': the other Megas sit out
    }
    const statuses = rows.length ? statusesFor(rows, opponents.length) : opponents.map(() => 'unanswered');
    return { mega, statuses, ...scoreStatuses(statuses, opponents) };
  });
  const best = scenarios.reduce((a, b) => (b.teamScore > a.teamScore ? b : a));
  return { best, scenarios };
}

/** Team score (0–100) and usage shares from opponent statuses. */
export function scoreStatuses(statuses, opponents) {
  const totalUsage = opponents.reduce((s, o) => s + o.usage, 0) || 1;
  const share = { covered: 0, thin: 0, unanswered: 0 };
  statuses.forEach((st, i) => { share[st] += opponents[i].usage / totalUsage; });
  const teamScore = Math.round(100 * (share.covered * STATUS_POINTS.covered + share.thin * STATUS_POINTS.thin));
  return { teamScore, share };
}

/**
 * @param {object[]} yourSets   Parsed sets from parseSets()
 * @param {object}   chaosData  Trimmed chaos JSON ({ info, data })
 * @param {object}   [options]
 * @param {number}   [options.top=40]  how many of the most-used Pokémon to test against (0 with extras: extras only)
 * @param {{ set, usage }[]} [options.extra]  extra opponents with assumed usage (see parseWeightedSets)
 * @param {'likely'|'strict'} [options.rolls='likely']  which rolls the answer rules read (ROLL_RULES)
 * @param {'evolve'|'bring'} [options.megaRule='evolve']  with 2+ Megas (MEGA_RULES)
 * @returns {MetaReport}  see docs/agent-tools.md for the shape
 */
export function buildMetaReport(yourSets, chaosData, { top = 40, extra = [], rolls = 'likely', megaRule = 'evolve' } = {}) {
  const meta = prepareMeta(chaosData, { top, extra });
  const { opponents, skipped } = meta;
  const yours = yourSets.map(set => prepareSet(set));
  const totalUsage = opponents.reduce((s, o) => s + o.usage, 0) || 1;

  // ── Every matchup ───────────────────────────────────────────────────────────
  const rows = yours.map(you => answerRow(you, opponents, rolls));
  const multiMega = yours.filter(y => isMega(y.name)).length > 1;
  const members = yours.map((you, k) => ({
    name: you.name, isMega: isMega(you.name), row: rows[k],
    baseRow: multiMega && megaRule === 'evolve' && isMega(you.name) ? answerRow(prepareSet(yourSets[k], { asBase: true }), opponents, rolls) : undefined,
  }));
  const { best, scenarios } = scoreWithMegas(members, opponents, megaRule);
  const statuses = best.statuses;
  const RANK = { unanswered: 0, thin: 1, covered: 2 };
  const threats = opponents.map((opp, i) => {
    const answers = rows.map(r => r[i]);
    return {
      name: opp.name,
      usagePct: round1(opp.usage * 100),
      item: opp.item ? (gen.items.get(opp.item)?.name ?? opp.item) : null,
      ability: opp.pokemon.ability ?? null,
      source: opp.source,
      spread: opp.spread,
      // Every spread damage was run against, most-used first; the first is the one answers are judged on.
      spreads: (opp.spreads ?? []).map(v => ({ nature: v.nature, evs: v.evs, sharePct: round1(v.share * 100),
        source: v.source, sourceLabel: v.source === 'extra' ? 'your --extra file' : spreadSourceLabel(v.source), speed: v.speed })),
      moves: opp.moveShares,
      speed: opp.speed,
      status: statuses[i],
      // With 2+ Megas: a different Mega choice that handles this opponent better.
      ...(multiMega ? { betterWith: scenarios.filter(sc => RANK[sc.statuses[i]] > RANK[statuses[i]]).map(sc => ({ mega: sc.mega, status: sc.statuses[i] })) } : {}),
      ohkos: koList(answers, a => a.mon, a => a.takesKoChance, a => a.takesKo),
      answers,
    };
  });

  // ── Roll-ups ────────────────────────────────────────────────────────────────
  const { teamScore, share } = best;

  const team = yours.map((you, y) => {
    const mine = threats.map(t => t.answers[y]);
    const weighted = pred => round1(100 * mine.reduce((s, a, i) => s + (pred(a) ? opponents[i].usage : 0), 0) / totalUsage);
    return {
      name: you.name,
      speed: you.speed,
      answers:       mine.filter(a => a.quality !== 'none').length,
      strongAnswers: mine.filter(a => a.quality === 'strong').length,
      answersUsagePct:   weighted(a => a.quality !== 'none'),
      outspeedsUsagePct: weighted(a => a.outspeeds),
      ohkoedBy: koList(mine, (a, i) => threats[i].name, a => a.takesKoChance, a => a.takesKo),
    };
  });

  const notableMoves = {};
  for (const [id, label] of Object.entries(NOTABLE_MOVES)) {
    const users = opponents.filter(o => o.moves.some(m => toId(m) === id)).map(o => o.name);
    if (users.length) notableMoves[label] = users;
  }

  // ── Facts first ─────────────────────────────────────────────────────────────
  const sure = o => o.ko === 'guaranteed' || o.ko === 'likely';
  const answeredBy = t => t.answers.filter(a => a.quality !== 'none').map(a => a.mon);
  const summary = {
    unanswered: threats.filter(t => t.status === 'unanswered').map(t => ({ name: t.name, usagePct: t.usagePct })),
    thin: threats.filter(t => t.status === 'thin').map(t => ({ name: t.name, usagePct: t.usagePct, answeredBy: answeredBy(t) })),
    // Opponents that likely or surely OHKO two or more of your Pokémon.
    bigThreats: threats.map(t => ({ name: t.name, usagePct: t.usagePct, ohkos: t.ohkos.filter(sure) }))
      .filter(t => t.ohkos.length >= 2)
      .sort((a, b) => b.ohkos.length - a.ohkos.length || b.usagePct - a.usagePct),
    // What each of your Pokémon likely or surely OHKOs, and what does that to it.
    ohkoTable: team.map((m, y) => ({
      name: m.name,
      ohkos: threats.filter(t => sure({ ko: t.answers[y].ko })).map(t => t.name),
      ohkoedBy: m.ohkoedBy.filter(sure).map(o => o.name),
    })),
    // OHKOs (at least half the rolls) on some of the opponent's spreads and not
    // others: worth a closer look. Most-used opponents first.
    spreadSensitive: threats.flatMap(t => t.answers.flatMap(a => {
      const x = a.acrossSpreads;
      if (!x) return [];
      const rows = [];
      if (x.spreadSensitive.out) rows.push({ attacker: a.mon, defender: t.name, opponentUsagePct: t.usagePct, move: a.move, ...x.out });
      if (x.spreadSensitive.taken) rows.push({ attacker: t.name, defender: a.mon, opponentUsagePct: t.usagePct, move: a.takesMove, ...x.taken });
      return rows;
    })).sort((a, b) => b.opponentUsagePct - a.opponentUsagePct),
    speed: {
      yours: team.map(m => ({ name: m.name, speed: m.speed, fasterThanUsagePct: m.outspeedsUsagePct })),
      // Opponents faster than every Pokémon on your team (raw speed, Choice Scarf counted).
      fasterThanAll: threats.filter(t => t.answers.every(a => !a.outspeeds)).map(t => ({ name: t.name, speed: t.speed, usagePct: t.usagePct })),
    },
  };

  return {
    format: chaosData.info?.metagame ?? null,
    rolls,
    battles: chaosData.info?.['number of battles'] ?? null,
    top: meta.fromUsage,
    extra: meta.fromExtra,
    skipped,
    summary,
    usageShare: { covered: round1(share.covered * 100), thin: round1(share.thin * 100), unanswered: round1(share.unanswered * 100) },
    megas: yours.filter(y => isMega(y.name)).map(y => y.name),
    megaRule,
    megaScenarios: multiMega ? scenarios.map(sc => ({ mega: sc.mega, teamScore: sc.teamScore,
      unanswered: opponents.filter((o, i) => sc.statuses[i] === 'unanswered').map(o => o.name) })) : null,
    playsMega: multiMega ? best.mega : null,
    team,
    problems: threats.filter(t => t.status !== 'covered').map(t => ({ name: t.name, usagePct: t.usagePct, status: t.status, ohkos: t.ohkos })),
    notableMoves,
    threats,
    roughScore: { teamScore, note: SCORE_NOTE },
  };
}
