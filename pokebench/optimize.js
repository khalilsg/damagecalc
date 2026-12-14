/**
 * pokebench/optimize.js
 * Optimization mode: find the stat-point thresholds where a KO or a survival flips.
 *
 * Offense: Atk or SpA 0–32 under a neutral and a boosting nature. For each
 *   (opponent, move), the fewest points that reach each KO tier.
 * Defense: for each opponent move, under a neutral and a boosting nature, the
 *   cheapest HP + Def (physical hits) or HP + SpD (special hits, and Psyshock-
 *   style moves count as physical) that survives its highest roll, searched
 *   point by point. Also which hits are survived with nothing invested, and
 *   which can't be survived at 32 / 32.
 *
 * computeOptimize() returns plain data (the --json output); runOptimize()
 * prints it as tables.
 */

import { Generations, Move } from '@smogon/calc';
import { makePokemon, runCalc, isMoveUsable, resolveSpecies, getSpeciesData } from './calc.js';
import { renderOptimizeSection } from './render.js';
import { usualAbility, megaAbility, weatherFor, setCount, spreadText, spreadSourceLabel } from '../src/metaReport.js';
import { isMega } from '../src/leadSelector/score.js';

const gen = Generations.get(9);

const SKIP_MOVES = new Set([
  'Protect', 'Wide Guard', 'Quick Guard', 'Tailwind', 'After You',
  'Follow Me', 'Rage Powder', 'Helping Hand', 'Fake Out', 'Parting Shot',
  'Encore', 'Taunt', 'Thunder Wave', 'Will-O-Wisp', 'Toxic', 'Spore',
  'Sleep Powder', 'Swagger', 'Attract', 'Perish Song', 'Heal Pulse',
  'Light Screen', 'Reflect', 'Trick Room', 'Rain Dance', 'Sunny Day',
  'Sandstorm', 'Hail', 'Snowscape', 'Icy Wind', 'Electroweb',
  'Scary Face', 'Memento', 'Healing Wish',
]);

// Weakest to strongest.
export const KO_TIERS = ['2hit-range', 'chance-2HKO', '2HKO', 'chance-OHKO', 'OHKO'];
const TIER_LABEL = {
  'OHKO': 'Guaranteed OHKO', 'chance-OHKO': 'Chance OHKO', '2HKO': 'Guaranteed 2HKO',
  'chance-2HKO': 'Chance 2HKO', '2hit-range': '2-hit range',
};

/** KO tier of one calc result, or 'none'. */
export function koTier(r) {
  if (!r) return 'none';
  const t = r.kochanceText ?? '';
  if (t.includes('guaranteed OHKO')) return 'OHKO';
  if (t.includes('OHKO'))            return 'chance-OHKO';
  if (t.includes('guaranteed 2HKO') || (t.includes('2HKO') && r.maxPct >= 50)) return '2HKO';
  if (t.includes('2HKO'))            return 'chance-2HKO';
  if (r.maxPct >= 50)                return '2hit-range';
  return 'none';
}

const round1 = n => Math.round(n * 10) / 10;
const BUDGET = 66;   // Champions: stat points across all stats
const toId = s => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const moveName = id => gen.moves.get(toId(id))?.name ?? id;

/** The defense a move hits: Psyshock and friends are special but hit Def. */
export function defenseHit(move) {
  try {
    const m = new Move(gen, move);
    if (m.overrideDefensiveStat) return m.overrideDefensiveStat;
    return m.category === 'Physical' ? 'def' : m.category === 'Special' ? 'spd' : null;
  } catch { return null; }
}

/**
 * Smallest x in [lo, hi] with ok(x) true, given ok is monotonic; or null.
 */
function firstTrue(lo, hi, ok) {
  if (!ok(hi)) return null;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (ok(mid)) hi = mid; else lo = mid + 1;
  }
  return lo;
}

/** Opponents with the ability they usually have (a Mega's from Showdown's data). */
function opponentProfile(opp) {
  const name = resolveSpecies(opp.name);
  if (!name) return null;
  const ability = isMega(name) ? megaAbility(name) : usualAbility(name, opp.entry ?? {});
  const spread = opp.spreads[0] ?? { nature: 'Serious', evs: {} };
  const item = opp.items.map(i => i.name).filter(Boolean)[0];
  // Thresholds use the most-used spread only; say where it came from.
  const total = opp.entry?.count || opp.spreads.reduce((a, x) => a + (x.pct ?? 0), 0);
  return { name, ability, spread: { nature: spread.nature, evs: spread.evs, source: spread.source ?? null,
    sharePct: opp.spreads[0] && total ? round1(100 * spread.pct / total) : null }, item, usagePct: round1((opp.usagePct ?? 0) * 100) };
}

/**
 * @param {object}   userSpec   { resolvedName, nature, evs, item, ability?, moves }
 * @param {object[]} opponents  from pokebench/chaos.js (parseOpponents / getSpecificOpponents),
 *                              each optionally with `entry` (its usage entry, for abilities and move shares)
 * @param {object}   [opts]
 * @param {number}   [opts.moveShareMin=0.1]  opponent moves on fewer of its sets are left out of defense
 * @returns {object} see docs/agent-tools.md ("PokéBench optimizer")
 */
export function computeOptimize(userSpec, opponents, { moveShareMin = 0.1 } = {}) {
  const species = getSpeciesData(userSpec.resolvedName);
  if (!species) throw new Error(`Species not found: ${userSpec.resolvedName}`);
  const userAbility = userSpec.ability
    ?? (isMega(userSpec.resolvedName) ? megaAbility(userSpec.resolvedName) : undefined);
  const userWeather = weatherFor(userAbility ?? species.abilities?.[0]);

  const isSpecial = (userSpec.evs.spa ?? 0) > 0 || species.baseStats.spa >= species.baseStats.atk;
  const offStat = isSpecial ? 'spa' : 'atk';
  const offNatures = isSpecial ? ['Serious', 'Modest'] : ['Serious', 'Adamant'];

  const profiles = opponents.map(o => ({ o, p: opponentProfile(o) })).filter(x => x.p);
  const notes = [];

  // ── Offense ──
  // The rest of the spread stays as given; a threshold "fits" if it stays within 66 points.
  const otherPoints = Object.entries(userSpec.evs).filter(([k]) => k !== offStat).reduce((s, [, v]) => s + (v ?? 0), 0);
  const offense = [];
  for (const nature of offNatures) {
    for (const { p } of profiles) {
      const def = makePokemon(p.name, p.spread, p.item, {}, p.ability);
      for (const move of userSpec.moves) {
        if (SKIP_MOVES.has(moveName(move)) || !isMoveUsable(move)) continue;
        let best = -1;
        const steps = [];          // each point where the KO tier goes up
        const firstPoints = {};    // every tier → fewest points (a jump can pass several)
        for (let pts = 0; pts <= 32; pts++) {
          const spread = { nature, evs: { ...userSpec.evs, atk: offStat === 'atk' ? pts : 0, spa: offStat === 'spa' ? pts : 0 } };
          const atk = makePokemon(userSpec.resolvedName, spread, userSpec.item, {}, userAbility);
          const r = runCalc(atk, def, move, { weather: userWeather });
          const tier = koTier(r);
          const rank = KO_TIERS.indexOf(tier);
          if (rank > best) {
            for (let k = best + 1; k <= rank; k++) firstPoints[KO_TIERS[k]] = pts;
            steps.push({ points: pts, tier, minPct: round1(r.minPct), maxPct: round1(r.maxPct), fits: otherPoints + pts <= BUDGET });
            best = rank;
          }
        }
        if (steps.length) offense.push({ opponent: p.name, move: moveName(move), nature, stat: offStat, steps, firstPoints });
      }
    }
  }

  // ── Defense ──
  const defense = [];
  const alreadySurvives = [];
  const cannotSurvive = [];
  const NATURES = { def: ['Serious', 'Bold'], spd: ['Serious', 'Calm'] };
  for (const { o, p } of profiles) {
    const atk = makePokemon(p.name, p.spread, p.item, {}, p.ability);
    const oppWeather = weatherFor(atk.ability);
    const total = o.entry ? setCount(o.entry) : null;
    const moves = o.moves
      .map(m => ({ id: m.name, name: moveName(m.name), share: total ? Math.min(1, m.pct / total) : null }))
      .filter(m => !SKIP_MOVES.has(m.name) && isMoveUsable(m.name))
      .filter(m => m.share == null || m.share >= moveShareMin)
      .slice(0, 10);
    for (const m of moves) {
      const stat = defenseHit(m.name);
      if (!stat) continue;
      const pct = m.share == null ? null : round1(m.share * 100);
      const calcAt = (nature, hp, d) => {
        const evs = { hp, atk: 0, def: stat === 'def' ? d : 0, spa: 0, spd: stat === 'spd' ? d : 0, spe: 0 };
        return runCalc(atk, makePokemon(userSpec.resolvedName, { nature, evs }, userSpec.item, {}, userAbility), m.name, { weather: oppWeather });
      };
      const zero = calcAt('Serious', 0, 0);
      if (!zero) continue;
      if (zero.maxPct < 100) { alreadySurvives.push({ opponent: p.name, move: m.name, movePct: pct, maxPct: round1(zero.maxPct) }); continue; }
      let anySurvive = false;
      for (const nature of NATURES[stat]) {
        let best = null;
        for (let hp = 0; hp <= 32; hp++) {
          if (best && hp >= best.total) break;               // can't beat the cheapest found
          const d = firstTrue(0, 32, x => (calcAt(nature, hp, x)?.maxPct ?? 0) < 100);
          if (d == null) continue;
          if (!best || hp + d < best.total) best = { hp, [stat]: d, total: hp + d };
        }
        if (!best) continue;
        anySurvive = true;
        const r = calcAt(nature, best.hp, best[stat]);
        defense.push({ opponent: p.name, move: m.name, movePct: pct, defStat: stat, nature,
          hp: best.hp, points: best[stat], total: best.total, pointsLeft: BUDGET - best.total,
          minPct: round1(r.minPct), maxPct: round1(r.maxPct) });
      }
      if (!anySurvive) {
        const r = calcAt(NATURES[stat][1], 32, 32);
        cannotSurvive.push({ opponent: p.name, move: m.name, movePct: pct, defStat: stat, minPct: round1(r.minPct), maxPct: round1(r.maxPct) });
      }
    }
  }

  if (profiles.some(({ o }) => !o.entry)) notes.push('Some opponents had no usage entry: default ability, and all their listed moves are used.');
  return {
    mon: userSpec.resolvedName,
    item: userSpec.item ?? null,
    ability: userAbility ?? species.abilities?.[0] ?? null,
    moves: userSpec.moves.map(moveName),
    opponents: profiles.map(({ p }) => ({ name: p.name, usagePct: p.usagePct, item: p.item ? gen.items.get(toId(p.item))?.name ?? p.item : null, ability: p.ability ?? null, spread: p.spread })),
    offense: { stat: offStat, natures: offNatures, otherPoints, thresholds: offense },
    defense: { natures: NATURES, moveShareMin, thresholds: defense, alreadySurvives, cannotSurvive },
    notes,
  };
}

// ── Text output ───────────────────────────────────────────────────────────────

export async function runOptimize(userSpec, opponents) {
  process.stderr.write('Running optimization (may take a moment)...\n');
  const r = computeOptimize(userSpec, opponents);

  console.log(`\n═══ OPTIMIZATION: OFFENSE (${r.offense.stat.toUpperCase()} 0–32) ═══\n`);
  const off = r.offense.thresholds.flatMap(t => t.steps.map(st => ({
    investment: `${t.nature} ${st.points} ${t.stat.toUpperCase()}${st.fits ? '' : ' (over 66)'}`, opponent: t.opponent, move: t.move,
    damage: `${st.minPct}–${st.maxPct}%`, koTier: TIER_LABEL[st.tier],
  })));
  if (off.length === 0) console.log('  No new KO thresholds found across tested spreads.\n');
  else renderOptimizeSection(off, ['Investment', 'Opponent', 'Move', 'Damage', 'KO tier']);

  console.log('\n═══ OPTIMIZATION: DEFENSE (cheapest HP + Def/SpD to survive the highest roll) ═══\n');
  const def = r.defense.thresholds.map(t => ({
    investment: `${t.nature} HP ${t.hp} / ${t.defStat === 'def' ? 'Def' : 'SpD'} ${t.points} (${t.total})`,
    opponent: t.opponent, move: t.move, incoming: `${t.minPct}–${t.maxPct}%`, share: t.movePct == null ? '—' : `${t.movePct}%`,
  }));
  if (def.length === 0) console.log('  No new survival thresholds found across tested spreads.\n');
  else renderOptimizeSection(def, ['Investment', 'Opponent', 'Their Move', 'Incoming', 'Move use']);
  if (r.defense.cannotSurvive.length)
    console.log(`  Not survivable at 32 HP / 32 Def or SpD: ${r.defense.cannotSurvive.map(c => `${c.opponent} ${c.move} (${c.minPct}–${c.maxPct}%)`).join(', ')}\n`);
  if (r.defense.alreadySurvives.length)
    console.log(`  Survived with no investment: ${r.defense.alreadySurvives.map(c => `${c.opponent} ${c.move}`).join(', ')}\n`);
  console.log('  Thresholds use each opponent\'s most-used spread only (the standard check covers its top 5):');
  console.log(`  ${r.opponents.map(o => `${o.name} ${spreadText(o.spread)}${o.spread.sharePct != null ? ` ${o.spread.sharePct}%` : ''} [${spreadSourceLabel(o.spread.source)}]`).join('; ')}\n`);
}
