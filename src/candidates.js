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
import { prepareSet, prepareMeta, answerRow, statusesFor, scoreStatuses, likelyMoves, usualAbility } from './metaReport.js';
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
 * @returns {{
 *   baseline: { teamScore, with: string|null },   with: the replaced member, or null
 *   withoutSlot: { teamScore },                    the fixed members alone
 *   tried: number, skipped: object[], opponents: number,
 *   candidates: [{ name, usagePct, set, speed, teamScore, delta,
 *                  fixes: [{ name, usagePct, from, to }], breaks: [...] }]
 * }}
 *   fixes/breaks compare with the baseline team (current member, or the
 *   fixed members alone for an empty slot).
 */
export function rankCandidates({ fixedSets, currentSet = null, candidates, chaosData, top = 40, extra = [], limit = 15, rolls = 'likely' }) {
  const meta = prepareMeta(chaosData, { top, extra });
  const { opponents } = meta;
  const fixedRows = fixedSets.map(set => answerRow(prepareSet(set), opponents, rolls));

  const fixedOnly = fixedRows.length ? statusesFor(fixedRows, opponents.length) : opponents.map(() => 'unanswered');
  const withoutSlot = scoreStatuses(fixedOnly, opponents);

  let baselineStatuses = fixedOnly;
  let baselineScore = withoutSlot.teamScore;
  if (currentSet) {
    const row = answerRow(prepareSet(currentSet), opponents, rolls);
    baselineStatuses = statusesFor([...fixedRows, row], opponents.length);
    baselineScore = scoreStatuses(baselineStatuses, opponents).teamScore;
  }

  const skipped = [...meta.skipped.map(s => ({ ...s, as: 'opponent' }))];
  const ranked = [];
  for (const { name, set, usage } of candidates) {
    let you;
    try { you = prepareSet(set); } catch (e) { skipped.push({ name, reason: e.message, as: 'candidate' }); continue; }
    const row = answerRow(you, opponents, rolls);
    const statuses = statusesFor([...fixedRows, row], opponents.length);
    const { teamScore } = scoreStatuses(statuses, opponents);
    const change = dir => opponents
      .map((o, i) => ({ name: o.name, usagePct: round1(o.usage * 100), from: baselineStatuses[i], to: statuses[i] }))
      .filter(c => dir * (RANK[c.to] - RANK[c.from]) > 0)
      .sort((a, b) => b.usagePct - a.usagePct);
    const fixes = change(1);
    const breaks = change(-1);
    ranked.push({
      name: you.name, usagePct: usage == null ? null : round1(usage * 100),
      set: describeSet(set), speed: you.speed,
      teamScore, delta: teamScore - baselineScore,
      fixes, breaks,
      fixedUsagePct: round1(fixes.reduce((s, f) => s + f.usagePct, 0)),
    });
  }
  ranked.sort((a, b) => (b.teamScore - a.teamScore) || (b.fixedUsagePct - a.fixedUsagePct) || a.name.localeCompare(b.name));

  return {
    format: chaosData.info?.metagame ?? null,
    rolls,
    opponents: opponents.length,
    top: meta.fromUsage,
    extra: meta.fromExtra,
    baseline: { teamScore: baselineScore, with: currentSet ? prepareSet(currentSet).name : null },
    withoutSlot: { teamScore: withoutSlot.teamScore },
    tried: ranked.length,
    skipped,
    candidates: ranked.slice(0, limit),
  };
}
