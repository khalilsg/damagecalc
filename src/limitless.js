/**
 * src/limitless.js
 *
 * Pure helpers for turning Limitless tournament team lists into a usage file
 * shaped like the trimmed Smogon chaos files, so team-report (and the other
 * agent tools) can read it with --format. The network side lives in
 * scripts/import-limitless.js.
 *
 * Limitless team lists give species, item, ability, nature and moves, typed
 * by players (so with the odd typo), and no stat points. Spreads are borrowed
 * from Smogon usage data, or guessed from the nature; the output says which.
 *
 * Nothing that identifies a player is kept: only placings and records.
 */

export const toId = s => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

const STATS = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'];

export const NATURES = [
  'Adamant', 'Bashful', 'Bold', 'Brave', 'Calm', 'Careful', 'Docile', 'Gentle',
  'Hardy', 'Hasty', 'Impish', 'Jolly', 'Lax', 'Lonely', 'Mild', 'Modest',
  'Naive', 'Naughty', 'Quiet', 'Quirky', 'Rash', 'Relaxed', 'Sassy', 'Serious', 'Timid',
];

// Nature → [raised stat, lowered stat] (neutral natures: null)
const NATURE_EFFECTS = {
  Lonely: ['atk', 'def'], Brave: ['atk', 'spe'], Adamant: ['atk', 'spa'], Naughty: ['atk', 'spd'],
  Bold: ['def', 'atk'], Relaxed: ['def', 'spe'], Impish: ['def', 'spa'], Lax: ['def', 'spd'],
  Timid: ['spe', 'atk'], Hasty: ['spe', 'def'], Jolly: ['spe', 'spa'], Naive: ['spe', 'spd'],
  Modest: ['spa', 'atk'], Mild: ['spa', 'def'], Quiet: ['spa', 'spe'], Rash: ['spa', 'spd'],
  Calm: ['spd', 'atk'], Gentle: ['spd', 'def'], Sassy: ['spd', 'spe'], Careful: ['spd', 'spa'],
};

// ── Event selection ───────────────────────────────────────────────────────────

/**
 * Which regulations of a series an event's name mentions: "Reg M-D", "M-D",
 * "MD", "M/D", "Regulation M-D", and styled Unicode like "𝗠-𝐃" all give "D".
 * @returns {string[]} upper-case letters, e.g. ["D"]
 */
export function regsMentioned(eventName, series = 'M') {
  const name = String(eventName ?? '').normalize('NFKC');
  const re = new RegExp(`(?:^|[^a-z0-9])${series}[\\s\\-/.]?([a-z])(?=[^a-z0-9]|$)`, 'gi');
  return [...new Set([...name.matchAll(re)].map(m => m[1].toUpperCase()))];
}

/** Does an event's name say it runs this regulation? `reg` is e.g. "M-D". */
export function nameMentionsReg(eventName, reg) {
  const [series, letter] = String(reg).toUpperCase().split('-');
  if (!series || !letter) return false;
  return regsMentioned(eventName, series).includes(letter);
}

/** Does the name give a different regulation of the same series (and not this one)? */
export function nameMentionsOtherReg(eventName, reg) {
  const [series, letter] = String(reg).toUpperCase().split('-');
  const found = regsMentioned(eventName, series);
  return found.length > 0 && !found.includes(letter);
}

/**
 * Does a team use something only this regulation allows — a Pokémon or item
 * the previous regulation banned? That marks a mis-tagged event as this one.
 * @param {object[]} sets         converted sets
 * @param {Set<string>} unbanned  ids banned last regulation and allowed now
 */
export function usesUnbanned(sets, unbanned, baseOf = name => name) {
  return sets.some(s => unbanned.has(toId(s.name)) || unbanned.has(toId(baseOf(s.name))) || (s.item && unbanned.has(toId(s.item))));
}

// ── Names ─────────────────────────────────────────────────────────────────────

function editDistance(a, b) {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      dp[i][j] = a[i - 1] === b[j - 1] ? dp[i - 1][j - 1] : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
  return dp[a.length][b.length];
}

/**
 * A name fixer over a list of correct names. Exact (ignoring case and
 * punctuation) wins; then the single closest name within `maxDist` edits;
 * then, with `prefix`, the single name that starts with what was typed (at
 * least 4 letters: "Dragon" → Dragon's Maw). Null when there is none or the
 * best candidates tie.
 */
export function nameFixer(names, maxDist = 2, { prefix = false } = {}) {
  const byId = new Map(names.map(n => [toId(n), n]));
  const ids = [...byId.keys()];
  const cache = new Map();
  return raw => {
    const id = toId(raw);
    if (!id) return null;
    if (byId.has(id)) return byId.get(id);
    if (cache.has(id)) return cache.get(id);
    let best = null, bestDist = maxDist + 1, tie = false;
    for (const cand of ids) {
      if (Math.abs(cand.length - id.length) > maxDist) continue;
      const d = editDistance(id, cand);
      if (d < bestDist) { best = cand; bestDist = d; tie = false; }
      else if (d === bestDist) tie = true;
    }
    let out = best && !tie ? byId.get(best) : null;
    if (!out && prefix && id.length >= 4) {
      const starts = ids.filter(cand => cand.startsWith(id));
      if (starts.length === 1) out = byId.get(starts[0]);
    }
    cache.set(id, out);
    return out;
  };
}

// ── Team conversion ───────────────────────────────────────────────────────────

const fixNature = nameFixer(NATURES, 2);
const NO_ITEM = new Set(['', 'none', 'noitem', 'nothing']);

/**
 * One Limitless team list → parsed sets (the shape parseSets() returns).
 * Players type these by hand, so names are corrected where exactly one
 * correction fits; anything else is left as typed for the legality check
 * to reject.
 *
 * @param {object[]} decklist  [{ id, name, item, ability, attacks, nature }]
 * @param {object}   names
 *   species(raw) → name|null
 *   speciesForItem(name, item) → name|null   a forme the item needs (Floette + Floettite → Floette-Eternal)
 *   item(raw) → name|null
 *   ability(raw, species) → name|null        corrected against that species' abilities
 *   move(raw, species) → name|null           corrected against moves that species learns
 * @returns {{ sets: object[], corrections: string[], problems: string[] }}
 */
export function teamToSets(decklist, names) {
  const corrections = [];
  const problems = [];
  const fix = (kind, raw, fixer) => {
    if (raw == null || String(raw).trim() === '') return undefined;
    const fixed = fixer(raw);
    if (!fixed) { problems.push(`unknown ${kind} "${raw}"`); return String(raw); }
    if (toId(fixed) !== toId(raw)) corrections.push(`${kind} "${raw}" → ${fixed}`);   // not mere case
    return fixed;
  };
  const sets = (decklist ?? []).map(mon => {
    let name = names.species(mon.id) ?? names.species(mon.name);
    if (!name) problems.push(`unknown species "${mon.name}"`);
    const item = NO_ITEM.has(toId(mon.item)) ? undefined : fix('item', mon.item, names.item);
    const forme = name && item && names.speciesForItem?.(name, item);
    if (forme && forme !== name) { corrections.push(`species "${mon.name}" → ${forme} (holds ${item})`); name = forme; }
    const species = name ?? mon.name;
    return {
      name: species,
      item,
      ability: fix('ability', mon.ability, raw => names.ability ? names.ability(raw, species) : raw),
      level: 50,
      evs: Object.fromEntries(STATS.map(s => [s, 0])),
      ivs: Object.fromEntries(STATS.map(s => [s, 31])),
      nature: fix('nature', mon.nature, fixNature) ?? 'Serious',
      moves: (mon.attacks ?? []).filter(Boolean).map(m => fix('move', m, raw => names.move(raw, species))),
    };
  });
  return { sets, corrections, problems };
}

// ── Spreads ───────────────────────────────────────────────────────────────────

/** "Timid:2/0/0/32/0/32" */
export function spreadKey(nature, evs) {
  return `${nature}:${STATS.map(s => evs[s] ?? 0).join('/')}`;
}

/**
 * A plausible spread from the nature alone: max the raised stat and the
 * attacking stat (or HP for bulky and slow natures), 2 points left over.
 * @param {string} nature
 * @param {'atk'|'spa'} offense  the attacking stat the species leans on
 */
export function guessSpread(nature, offense = 'atk') {
  const evs = Object.fromEntries(STATS.map(s => [s, 0]));
  const [up, down] = NATURE_EFFECTS[nature] ?? [null, null];
  const attack = up === 'atk' || up === 'spa' ? up
    : down === 'atk' ? 'spa' : down === 'spa' ? 'atk' : offense;
  if (up === 'def' || up === 'spd') { evs.hp = 32; evs[up] = 32; evs[up === 'def' ? 'spd' : 'def'] = 2; }
  else if (down === 'spe') { evs.hp = 32; evs[attack] = 32; evs.def = 2; }        // Trick Room
  else { evs[attack] = 32; evs.spe = 32; evs.hp = 2; }
  return spreadKey(nature, evs);
}

/**
 * Pick spreads for a species and nature from usage files, newest first: every
 * spread with that nature in the first file that has one, weighted by how
 * often that file sees each. Falls back to guessSpread.
 * @param {object[]} sources  [{ id, data }] trimmed chaos files, newest first
 * @returns {{ spreads: { spread: string, share: number }[], source: string }}
 *   source is the file the spreads came from, or 'guess'
 */
export function borrowSpreads(species, nature, sources, offense) {
  for (const { id, data } of sources) {
    const hits = Object.entries(data[species]?.Spreads ?? {}).filter(([k]) => k.startsWith(`${nature}:`));
    if (!hits.length) continue;
    const total = hits.reduce((a, [, n]) => a + n, 0);
    return { spreads: hits.map(([spread, n]) => ({ spread, share: total ? n / total : 1 / hits.length })), source: id };
  }
  return { spreads: [{ spread: guessSpread(nature, offense), share: 1 }], source: 'guess' };
}

/** The single most-used spread from borrowSpreads: { spread, source }. */
export function borrowSpread(species, nature, sources, offense) {
  const { spreads, source } = borrowSpreads(species, nature, sources, offense);
  return { spread: spreads.reduce((a, b) => (b.share > a.share ? b : a)).spread, source };
}

// ── Aggregation ───────────────────────────────────────────────────────────────

const sortDesc = obj => Object.fromEntries(Object.entries(obj).sort((a, b) => b[1] - a[1]));
const bump = (obj, key, w) => { if (key) obj[key] = (obj[key] ?? 0) + w; };

/** Weight of one standing: 1 for "equal", win rate for "record". */
export function teamWeight(standing, mode = 'equal') {
  if (mode === 'equal') return 1;
  const { wins = 0, losses = 0, ties = 0 } = standing.record ?? {};
  const games = wins + losses + ties;
  return games ? (wins + 0.5 * ties) / games : 0;
}

/**
 * Teams → chaos-shaped data. Each team's Pokémon are keyed the way chaos
 * keys them (a Mega under its Mega name).
 *
 * @param {{ sets: object[], weight: number }[]} teams
 * @param {object} helpers
 *   key(set) → species key            (e.g. Mega forme for a stone holder)
 *   spread(key, nature) → { spreads: [{ spread, share }], source }  (see borrowSpreads)
 *                         or { spread, source } for a single spread
 * @param {number} [teammatesTop=10]
 * @returns {{ data: object, teams: number, weight: number, spreadSources: object }}
 */
export function aggregateTeams(teams, { key, spread }, teammatesTop = 10) {
  const data = {};
  const spreadSources = {};
  let total = 0;
  for (const { sets, weight } of teams) {
    if (!(weight > 0)) continue;
    total += weight;
    const keys = sets.map(key);
    sets.forEach((set, i) => {
      const k = keys[i];
      const e = data[k] ??= { count: 0, Moves: {}, Items: {}, Abilities: {}, Natures: {}, Spreads: {}, SpreadSources: {}, Teammates: {} };
      e.count += weight;
      for (const m of new Set(set.moves.map(toId))) bump(e.Moves, m, weight);
      bump(e.Items, toId(set.item), weight);
      bump(e.Abilities, toId(set.ability), weight);
      bump(e.Natures, set.nature, weight);
      const got = spread(k, set.nature);
      const { source } = got;
      for (const { spread: sp, share } of got.spreads ?? [{ spread: got.spread, share: 1 }]) {
        bump(e.Spreads, sp, weight * share);
        e.SpreadSources[sp] ??= source;
      }
      spreadSources[source] = (spreadSources[source] ?? 0) + 1;
      keys.forEach((other, j) => { if (j !== i && other !== k) bump(e.Teammates, other, weight); });
    });
  }
  const round = n => Math.round(n * 1000) / 1000;
  for (const e of Object.values(data)) {
    e.usage = total ? e.count / total : 0;
    e.count = round(e.count);
    for (const f of ['Moves', 'Items', 'Abilities', 'Natures', 'Spreads']) e[f] = Object.fromEntries(Object.entries(sortDesc(e[f])).map(([k, v]) => [k, round(v)]));
    e.Teammates = Object.fromEntries(Object.entries(sortDesc(e.Teammates)).slice(0, teammatesTop).map(([k, v]) => [k, round(v)]));
  }
  const ordered = Object.fromEntries(Object.entries(data).sort((a, b) => b[1].usage - a[1].usage)
    .map(([k, e]) => [k, { usage: e.usage, count: e.count, Moves: e.Moves, Spreads: e.Spreads, SpreadSources: e.SpreadSources, Items: e.Items, Abilities: e.Abilities, Natures: e.Natures, Teammates: e.Teammates }]));
  return { data: ordered, teams: teams.filter(t => t.weight > 0).length, weight: round(total), spreadSources };
}

/**
 * The most common full set for a species, for a hand-editable --extra file:
 * its most-used item, ability, nature and spread, and its four most-used moves.
 * `display(kind, id)` turns a stored id ("whiteherb") back into a name.
 */
export function commonSetPaste(name, entry, display = (kind, id) => id) {
  const first = obj => Object.keys(obj ?? {})[0];
  const [nature, nums] = (first(entry.Spreads) ?? 'Serious:0/0/0/0/0/0').split(':');
  const evs = nums.split('/').map(Number);
  const labels = ['HP', 'Atk', 'Def', 'SpA', 'SpD', 'Spe'];
  const evLine = evs.map((v, i) => v ? `${v} ${labels[i]}` : null).filter(Boolean).join(' / ');
  const item = first(entry.Items);
  const ability = first(entry.Abilities);
  return [
    `${name}${item ? ` @ ${display('item', item)}` : ''}`,
    `Weight: ${Math.round(entry.usage * 1000) / 10}%`,
    ...(ability ? [`Ability: ${display('ability', ability)}`] : []),
    ...(evLine ? [`EVs: ${evLine}`] : []),
    `${nature} Nature`,
    ...Object.keys(entry.Moves ?? {}).slice(0, 4).map(m => `- ${display('move', m)}`),
  ].join('\n');
}
