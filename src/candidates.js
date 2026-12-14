/**
 * src/candidates.js
 *
 * Slot replacement search: for a team with one slot open (a member to
 * replace, or an empty sixth), try each candidate Pokémon on its most-used set
 * from a usage file, re-run the meta report, and rank by team score. Pure:
 * the CLI (cli/candidates.js) loads data and checks legality.
 *
 * The five fixed members' matchups are computed once; each candidate adds
 * only its own row.
 *
 * Public API:
 *   usageSet(name, entry, { takenItems }) → { set } | { reason }
 *   rankCandidates({ fixedSets, currentSet, candidates, chaosData, top, extra, limit }) → report
 */

import { Generations } from '@smogon/calc';
import { prepareSet, prepareMeta, answerRow, scoreWithMegas, likelyMoves, usualAbility, SCORE_NOTE } from './metaReport.js';
import { parseSpread } from './leadSelector/chaos.js';
import { isMega } from './leadSelector/score.js';

const gen = Generations.get(9);
const toId = s => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const round1 = n => Math.round(n * 10) / 10;
const RANK = { unanswered: 0, thin: 1, covered: 2 };

/**
 * A candidate's most-used set from its usage entry: top spread, the most-used
 * item not already on the team (Item Clause), its usual ability, and its four
 * most-used moves. A Mega must keep its own stone.
 * @param {string} name   usage-file key, e.g. "Charizard-Mega-Y"
 * @param {object} entry  usage entry ({ Moves, Spreads, Items, Abilities, count })
 * @param {{ takenItems?: Set<string> }} [opts]  item ids the rest of the team holds
 * @returns {{ set: object } | { reason: string }}
 */
export function usageSet(name, entry, { takenItems = new Set() } = {}) {
  const items = Object.entries(entry.Items ?? {}).sort((a, b) => b[1] - a[1]).map(([id]) => id)
    .filter(id => id && id !== 'nothing');
  let itemId;
  if (isMega(name)) {
    itemId = items.find(id => gen.items.get(id)?.megaStone);
    if (!itemId) return { reason: 'no Mega Stone in its usage data' };
    if (takenItems.has(itemId)) return { reason: `its stone is already on the team` };
  } else {
    itemId = items.find(id => !takenItems.has(id));   // none free: no item
  }
  const moves = likelyMoves(entry, 0).map(m => m.name).slice(0, 4);
  if (moves.length === 0) return { reason: 'no moves in its usage data' };
  const spreadKey = Object.entries(entry.Spreads ?? {}).sort((a, b) => b[1] - a[1])[0]?.[0];
  const spread = spreadKey ? parseSpread(spreadKey) : { nature: 'Serious', evs: {} };
  const evs = { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0, ...spread.evs };
  return {
    set: {
      name,
      item: itemId ? gen.items.get(itemId)?.name ?? itemId : undefined,
      ability: usualAbility(name, entry) ?? gen.species.get(toId(name))?.abilities?.[0],
      level: 50,
      evs,
      ivs: { hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31 },
      nature: spread.nature,
      moves,
    },
  };
}

const describeSet = set => ({ item: set.item ?? null, ability: set.ability ?? null, nature: set.nature, evs: set.evs, moves: set.moves });

/**
 * @param {object} args
 * @param {object[]} args.fixedSets    the members that stay (parsed sets)
 * @param {object|null} args.currentSet  the member being replaced, or null for an empty slot
 * @param {{ name, set, usage? }[]} args.candidates  sets to try (already legality-checked); usage as a fraction
 * @param {object} args.chaosData      usage file ({ info, data })
 * @param {number} [args.top=40]       opponents from usage
 * @param {object[]} [args.extra]      extra opponents ({ set, usage })
 * @param {number} [args.limit=15]     candidates to return
 * Ranked by the unanswered usage each removes, then the net usage it moves
 * to a better status, then the rough team score.
 * @returns {{
 *   baseline: { teamScore, with: string|null, unanswered },   with: the replaced member, or null
 *   withoutSlot: { teamScore },                    the fixed members alone
 *   tried: number, skipped: object[], opponents: number,
 *   candidates: [{ name, usagePct, set, speed, teamScore, delta,
 *                  fixes: [{ name, usagePct, from, to }], breaks: [...] }]
 * }}
 *   fixes/breaks compare with the baseline team (current member, or the
 *   fixed members alone for an empty slot).
 */
export function rankCandidates({ fixedSets, currentSet = null, candidates, chaosData, top = 40, extra = [], limit = 15, rolls = 'likely', megaRule = 'evolve' }) {
  const meta = prepareMeta(chaosData, { top, extra });
  const { opponents } = meta;

  // A member's row, and (lazily) its base-forme row for when another Mega is the one that evolves.
  // Statuses use each opponent's most-used spread only, so the archetype bounds aren't calculated.
  const fast = { bounds: false };
  const member = set => {
    const you = prepareSet(set);
    const m = { name: you.name, isMega: isMega(you.name), you, row: answerRow(you, opponents, rolls, fast) };
    if (m.isMega && megaRule === 'evolve') {
      let base;
      Object.defineProperty(m, 'baseRow', { get: () => (base ??= answerRow(prepareSet(set, { asBase: true }), opponents, rolls, fast)) });
    }
    return m;
  };
  const fixed = fixedSets.map(member);
  const score = members => scoreWithMegas(members, opponents, megaRule).best;

  const withoutSlot = fixed.length ? score(fixed) : { teamScore: 0, statuses: opponents.map(() => 'unanswered') };
  const baseline = currentSet ? score([...fixed, member(currentSet)]) : withoutSlot;

  const skipped = [...meta.skipped.map(s => ({ ...s, as: 'opponent' }))];
  const ranked = [];
  for (const { name, set, usage } of candidates) {
    let cand;
    try { cand = member(set); } catch (e) { skipped.push({ name, reason: e.message, as: 'candidate' }); continue; }
    const result = score([...fixed, cand]);
    const change = dir => opponents
      .map((o, i) => ({ name: o.name, usagePct: round1(o.usage * 100), from: baseline.statuses[i], to: result.statuses[i] }))
      .filter(c => dir * (RANK[c.to] - RANK[c.from]) > 0)
      .sort((a, b) => b.usagePct - a.usagePct);
    const fixes = change(1);
    const breaks = change(-1);
    const sumPct = list => round1(list.reduce((s, f) => s + f.usagePct, 0));
    ranked.push({
      name: cand.name, usagePct: usage == null ? null : round1(usage * 100),
      set: describeSet(set), speed: cand.you.speed,
      // Facts first: unanswered usage removed (or added), then everything else.
      unansweredRemovedPct: sumPct(fixes.filter(f => f.from === 'unanswered')),
      unansweredAddedPct: sumPct(breaks.filter(b => b.to === 'unanswered')),
      stillUnanswered: opponents.filter((o, i) => result.statuses[i] === 'unanswered').map(o => o.name),
      fixes, breaks,
      fixedUsagePct: sumPct(fixes),
      brokenUsagePct: sumPct(breaks),
      ...([...fixed, cand].filter(m => m.isMega).length > 1 ? { playsMega: result.mega } : {}),
      teamScore: result.teamScore, delta: result.teamScore - baseline.teamScore,
    });
  }
  const net = c => c.unansweredRemovedPct - c.unansweredAddedPct;
  ranked.sort((a, b) => (net(b) - net(a))
    || ((b.fixedUsagePct - b.brokenUsagePct) - (a.fixedUsagePct - a.brokenUsagePct))
    || (b.teamScore - a.teamScore) || a.name.localeCompare(b.name));

  return {
    format: chaosData.info?.metagame ?? null,
    rolls,
    megaRule,
    opponents: opponents.length,
    top: meta.fromUsage,
    extra: meta.fromExtra,
    ranking: 'unanswered usage removed, then net usage moved to a better status, then the rough team score',
    scoreNote: SCORE_NOTE,
    baseline: { teamScore: baseline.teamScore, with: currentSet ? prepareSet(currentSet).name : null,
      unanswered: opponents.filter((o, i) => baseline.statuses[i] === 'unanswered').map(o => ({ name: o.name, usagePct: round1(o.usage * 100) })) },
    withoutSlot: { teamScore: withoutSlot.teamScore },
    tried: ranked.length,
    skipped,
    candidates: ranked.slice(0, limit),
  };
}
