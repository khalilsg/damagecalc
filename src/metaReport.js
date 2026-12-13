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
 *   - each opponent is its single most-used spread and item, with the calc's
 *     default ability for the species
 *   - each opponent carries only the moves seen on at least MOVE_SHARE_MIN of
 *     its sets (the Lead Selector tab still uses its 8 most-used moves)
 *   - damage is the best single move, at full HP, with no Protect, redirection,
 *     Intimidate, Helping Hand, screens or stat stages
 *   - weather is applied only when the attacker's own ability sets it
 *   - Focus Sash is honored (a holder is never OHKOed); other defensive items
 *     and abilities are whatever @smogon/calc applies on its own
 *   - your damage is judged on its lowest roll, theirs on its highest, so
 *     "answers" are ones that work on every roll
 *
 * Public API:
 *   buildMetaReport(yourSets, chaosData, { top }) → MetaReport
 */

import { Generations, Field } from '@smogon/calc';
import { resolveSpeciesName, resolveSpeciesExact, megaFormeFor } from './calcEngine.js';
import { getOpponentRep } from './leadSelector/chaos.js';
import { bestDamage, buildYourPokemon, buildOpponentPokemon, isMega } from './leadSelector/score.js';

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

export const STATUS_POINTS = { covered: 1, thin: 0.5, unanswered: 0 };

const round1 = n => Math.round(n * 10) / 10;
const sum = obj => Object.values(obj ?? {}).reduce((s, v) => s + v, 0);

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
  return { ...hit, pct: 99.9, minPct: Math.min(hit.minPct, 99.9) };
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
function prepareYours(set) {
  let name = resolveSpeciesName(set.name);
  const mega = isMega(name) ? null : megaFormeFor(name, set.item);
  if (mega) name = mega;
  // A Mega's paste often lists its pre-Mega ability; in battle it has the Mega's.
  const ability = isMega(name) ? gen.species.get(toId(name))?.abilities?.[0] ?? set.ability : set.ability;
  const pokemon = buildYourPokemon({ ...set, ability }, name);
  return { name, pokemon, moves: (set.moves ?? []).filter(Boolean), speed: effectiveSpeed(pokemon), field: fieldFor(pokemon) };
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
      pokemon = buildOpponentPokemon({ ...rep, name: calcName });
    } catch (e) {
      skipped.push({ name, usagePct: round1(rep.usage * 100), reason: e.message });
      continue;
    }
    const moves = likelyMoves(entry);
    opponents.push({
      ...rep, pokemon,
      moves: moves.map(m => m.name),
      moveShares: moves.map(m => ({ move: m.name, pct: round1(m.share * 100) })),
      speed: effectiveSpeed(pokemon), field: fieldFor(pokemon),
    });
  }
  return { opponents, skipped };
}

/**
 * @param {object[]} yourSets   Parsed sets from parseSets()
 * @param {object}   chaosData  Trimmed chaos JSON ({ info, data })
 * @param {object}   [options]
 * @param {number}   [options.top=40]  how many of the most-used Pokémon to test against
 * @returns {MetaReport}  see docs/agent-tools.md for the shape
 */
export function buildMetaReport(yourSets, chaosData, { top = 40 } = {}) {
  if (!Number.isInteger(top) || top < 1) throw new Error(`top must be a whole number of at least 1 (got ${top}).`);

  const yours = yourSets.map(prepareYours);
  const { opponents, skipped } = prepareOpponents(chaosData, top);
  const totalUsage = opponents.reduce((s, o) => s + o.usage, 0) || 1;

  // ── Every matchup ───────────────────────────────────────────────────────────
  const threats = opponents.map(opp => {
    const answers = yours.map(you => {
      const hit   = sashCap(bestDamage(you.pokemon, opp.pokemon, you.moves, you.field), opp.pokemon);
      const taken = sashCap(bestDamage(opp.pokemon, you.pokemon, opp.moves, opp.field), you.pokemon);
      const outspeeds = you.speed > opp.speed;
      return {
        mon: you.name,
        move: hit.moveName,
        minPct: round1(hit.minPct), maxPct: round1(hit.pct),
        takesMove: taken.moveName,
        takesMinPct: round1(taken.minPct), takesMaxPct: round1(taken.pct),
        outspeeds,
        quality: answerQuality({ out: hit.minPct, taken: taken.pct, outspeeds }),
      };
    });
    return {
      name: opp.name,
      usagePct: round1(opp.usage * 100),
      item: opp.item ? (gen.items.get(opp.item)?.name ?? opp.item) : null,
      spread: opp.spread,
      moves: opp.moveShares,
      speed: opp.speed,
      status: threatStatus(answers.map(a => a.quality)),
      ohkos: answers.filter(a => a.takesMaxPct >= KO).map(a => a.mon),
      answers,
    };
  });

  // ── Roll-ups ────────────────────────────────────────────────────────────────
  const share = { covered: 0, thin: 0, unanswered: 0 };
  threats.forEach((t, i) => { share[t.status] += opponents[i].usage / totalUsage; });
  const teamScore = Math.round(100 * (share.covered * STATUS_POINTS.covered + share.thin * STATUS_POINTS.thin));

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
      ohkoedBy: threats.filter((t, i) => mine[i].takesMaxPct >= KO).map(t => t.name),
    };
  });

  const notableMoves = {};
  for (const [id, label] of Object.entries(NOTABLE_MOVES)) {
    const users = opponents.filter(o => o.moves.some(m => toId(m) === id)).map(o => o.name);
    if (users.length) notableMoves[label] = users;
  }

  return {
    format: chaosData.info?.metagame ?? null,
    battles: chaosData.info?.['number of battles'] ?? null,
    top: opponents.length,
    skipped,
    teamScore,
    usageShare: { covered: round1(share.covered * 100), thin: round1(share.thin * 100), unanswered: round1(share.unanswered * 100) },
    megas: yours.filter(y => isMega(y.name)).map(y => y.name),
    team,
    problems: threats.filter(t => t.status !== 'covered').map(t => ({ name: t.name, usagePct: t.usagePct, status: t.status, ohkos: t.ohkos })),
    notableMoves,
    threats,
  };
}
