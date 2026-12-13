/**
 * src/legality.js
 *
 * Pure legality check for a Champions-format team. No network and no DOM:
 * every fact about the format arrives through the `rules` argument, so the
 * same function runs in the CLI (cli/legality.js builds `rules` from Pokémon
 * Showdown's data) and in unit tests (a hand-built `rules`).
 *
 * Public API:
 *   checkTeam(sets, rules) → LegalityReport
 *
 * `rules` contract:
 *   format            string  label of the format being checked
 *   species(name)     → null | { id, name, legal, reason, baseSpecies,
 *                                isMega, requiredItems: string[], abilities: string[] }
 *   canLearn(id, moveId) → true | false | null   (null = no learnset known)
 *   move(name)        → null | { id, name }
 *   item(name)        → null | { id, name, legal, reason, megaStone?: { [baseSpecies]: megaForme } }
 *   isBanned(name)    → boolean   (format banlist: species, items, moves, abilities)
 *
 * Every check mirrors a rule Pokémon Showdown's validator enforces for the
 * Champions Flat Rules formats (VGC and BSS); see docs/agent-tools.md.
 */

export const EV_CAP   = 32;   // Champions: max stat points in one stat
export const EV_TOTAL = 66;   // Champions: max stat points across all stats

export const toId = s => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

const STAT_LABELS = { hp: 'HP', atk: 'Atk', def: 'Def', spa: 'SpA', spd: 'SpD', spe: 'Spe' };

const NATURES = new Set([
  'Adamant', 'Bashful', 'Bold', 'Brave', 'Calm', 'Careful', 'Docile', 'Gentle',
  'Hardy', 'Hasty', 'Impish', 'Jolly', 'Lax', 'Lonely', 'Mild', 'Modest',
  'Naive', 'Naughty', 'Quiet', 'Quirky', 'Rash', 'Relaxed', 'Sassy', 'Serious', 'Timid',
]);

// Team-level problems that say nothing about whether the sets themselves are legal.
const TEAM_ONLY_CODES = new Set(['team-incomplete']);

/**
 * @param {object[]} sets   Parsed sets from parseSets()
 * @param {object}   rules  See the contract above
 * @returns {{
 *   format: string, legal: boolean, setsLegal: boolean, complete: boolean,
 *   errors: Issue[], warnings: Issue[], megas: string[],
 * }}  Issue = { slot: number|null, species: string|null, code: string, message: string }
 *
 *   legal      — Showdown would accept the team as it stands
 *   setsLegal  — every set is legal; the only problems (if any) are team-level,
 *                such as having fewer than six Pokémon while drafting
 */
export function checkTeam(sets, rules) {
  const errors = [];
  const warnings = [];
  const megas = [];
  const seenSpecies = new Map();   // base species id → first slot
  const seenItems   = new Map();   // item id → first slot

  const issue = (list, slot, species, code, message) =>
    list.push({ slot, species, code, message });

  if (sets.length === 0) issue(errors, null, null, 'empty-team', 'No Pokémon found in the paste.');
  if (sets.length > 6)   issue(errors, null, null, 'team-size', `Team has ${sets.length} Pokémon; the maximum is 6.`);
  // Flat Rules include Min Team Size = 6, so Showdown rejects a short team.
  if (sets.length > 0 && sets.length < 6)
    issue(errors, null, null, 'team-incomplete', `Team has ${sets.length} Pokémon; Flat Rules require 6.`);

  sets.forEach((set, i) => {
    const slot = i + 1;
    const sp = rules.species(set.name);
    const label = sp?.name ?? set.name;
    const shown = set.nickname ? `${set.nickname} (${label})` : label;
    const err  = (code, msg) => issue(errors, slot, shown, code, msg);
    const warn = (code, msg) => issue(warnings, slot, shown, code, msg);

    // ── Species ───────────────────────────────────────────────────────────────
    if (!sp) {
      err('unknown-species', `"${set.name}" is not a known Pokémon.`);
      return;   // nothing else can be checked without a species
    }
    if (toId(sp.name) !== toId(set.name))
      warn('species-alias', `"${set.name}" was read as ${sp.name}.`);
    if (!sp.legal) err('illegal-species', `${sp.name} is not legal in ${rules.format}${sp.reason ? ` (${sp.reason})` : ''}.`);
    else if (rules.isBanned(sp.name) || rules.isBanned(sp.baseSpecies))
      err('banned-species', `${sp.name} is banned in ${rules.format}.`);

    const baseId = toId(sp.baseSpecies ?? sp.name);
    if (seenSpecies.has(baseId))
      err('species-clause', `Duplicate species: slot ${seenSpecies.get(baseId)} is also ${sp.baseSpecies ?? sp.name}.`);
    else seenSpecies.set(baseId, slot);

    // ── Item ──────────────────────────────────────────────────────────────────
    let itemId = null;
    let item = null;
    if (set.item) {
      item = rules.item(set.item);
      if (!item) err('unknown-item', `"${set.item}" is not a known item.`);
      else {
        itemId = item.id;
        if (!item.legal) err('illegal-item', `${item.name} is not legal in ${rules.format}${item.reason ? ` (${item.reason})` : ''}.`);
        else if (rules.isBanned(item.name)) err('banned-item', `${item.name} is banned in ${rules.format}.`);
        if (seenItems.has(item.id))
          err('item-clause', `Duplicate item: slot ${seenItems.get(item.id)} also holds ${item.name}.`);
        else seenItems.set(item.id, slot);
      }
    }
    // A Mega written as its base species holding its stone ("Charizard @
    // Charizardite Y", the way Showdown exports it) is that Mega in battle.
    let megaSp = null;
    if (sp.isMega) {
      megaSp = sp;
      const required = sp.requiredItems ?? [];
      if (required.length && !required.some(r => toId(r) === itemId))
        err('mega-stone', `${sp.name} must hold ${required.join(' or ')}.`);
    } else {
      const forme = item?.megaStone?.[sp.name];
      if (forme) {
        megaSp = rules.species(forme);
        if (megaSp && !megaSp.legal)
          err('illegal-species', `${megaSp.name} is not legal in ${rules.format}${megaSp.reason ? ` (${megaSp.reason})` : ''}.`);
        else if (megaSp && rules.isBanned(megaSp.name))
          err('banned-species', `${megaSp.name} is banned in ${rules.format}.`);
      }
    }
    if (megaSp) megas.push(megaSp.name);

    // ── Ability ───────────────────────────────────────────────────────────────
    if (!set.ability) warn('no-ability', 'No ability listed.');
    else {
      // Showdown accepts a Mega's own ability on the base species holding its stone.
      const allowed = [...(sp.abilities ?? []), ...(megaSp && megaSp !== sp ? megaSp.abilities ?? [] : [])];
      if (allowed.length && !allowed.some(a => toId(a) === toId(set.ability)))
        err('illegal-ability', `${sp.name} can't have ${set.ability}. Options: ${allowed.join(', ')}.`);
      else if (rules.isBanned(set.ability)) err('banned-ability', `${set.ability} is banned in ${rules.format}.`);
    }

    // ── Moves ─────────────────────────────────────────────────────────────────
    const moves = (set.moves ?? []).filter(Boolean);
    if (moves.length === 0) err('no-moves', 'No moves listed.');
    if (moves.length > 4)   err('too-many-moves', `${moves.length} moves listed; the maximum is 4.`);
    if (moves.length > 0 && moves.length < 4) warn('few-moves', `Only ${moves.length} move${moves.length === 1 ? '' : 's'} listed.`);
    const seenMoves = new Set();
    for (const raw of moves) {
      const moveId = toId(raw);
      if (seenMoves.has(moveId)) { err('duplicate-move', `${raw} is listed twice.`); continue; }
      seenMoves.add(moveId);
      const learns = rules.canLearn(sp.id, moveId);
      const known  = rules.move(raw);
      if (learns === true) {
        if (rules.isBanned(known?.name ?? raw)) err('banned-move', `${known?.name ?? raw} is banned in ${rules.format}.`);
        continue;
      }
      if (!known && learns !== true) err('unknown-move', `"${raw}" is not a known move.`);
      else if (learns === false)     err('illegal-move', `${sp.name} can't learn ${known.name} in ${rules.format}.`);
      else if (sp.legal) warn('unverified-move', `No learnset found for ${sp.name}; ${known.name} was not checked.`);
    }

    // ── IVs ───────────────────────────────────────────────────────────────────
    // Champions has no IVs: Showdown requires all six at 31 (so no 0 Spe for Trick Room).
    const lowIvs = Object.entries(STAT_LABELS).filter(([stat]) => (set.ivs?.[stat] ?? 31) !== 31);
    if (lowIvs.length)
      err('ivs', `IVs must all be 31 in Champions (${lowIvs.map(([stat, l]) => `${set.ivs[stat]} ${l}`).join(', ')} listed).${set.ivs.spe !== 31 ? ' For a slow Trick Room set, use a −Spe nature and 0 Spe stat points instead.' : ''}`);

    // ── Stat points, nature, level ────────────────────────────────────────────
    const values = Object.keys(STAT_LABELS).map(stat => set.evs?.[stat] ?? 0);
    const total  = values.reduce((sum, v) => sum + (Number.isFinite(v) ? v : 0), 0);
    if (values.some(v => v > EV_CAP) && values.every(v => v % 4 === 0) && total > 2 * EV_TOTAL) {
      // A paste written for mainline games (0–252 per stat): one message, not seven.
      err('ev-scale', `EVs look like mainline values (0–252). Champions uses 0–${EV_CAP} per stat and ${EV_TOTAL} in total.`);
    } else {
      Object.values(STAT_LABELS).forEach((label, k) => {
        const v = values[k];
        if (!Number.isInteger(v) || v < 0) err('bad-evs', `${label} EVs must be a whole number from 0 to ${EV_CAP} (got ${v}).`);
        else if (v > EV_CAP) err('ev-cap', `${v} ${label} EVs is over the Champions cap of ${EV_CAP} per stat.`);
      });
      if (total > EV_TOTAL) err('ev-total', `${total} EVs in total; the Champions limit is ${EV_TOTAL}.`);
      else if (total === 0 && (set.nature ?? 'Serious') === 'Serious')
        // Showdown's check for a set exported before it was trained.
        err('no-stat-points', `No stat points and a Serious nature: Showdown rejects this as a likely mistake. Spend the ${EV_TOTAL} points, or pick another neutral nature if it is intentional.`);
      else if (total < EV_TOTAL) warn('ev-unspent', `${EV_TOTAL - total} of ${EV_TOTAL} EVs are unspent.`);
    }

    if (!NATURES.has(set.nature)) err('unknown-nature', `"${set.nature}" is not a nature.`);
    if (set.level !== undefined && set.level !== 50) warn('level', `Level ${set.level} is listed; matches are played at level 50.`);
    if (set.teraType) warn('tera', 'Tera Type is listed, but Champions formats have no Terastallization.');
  });

  return {
    format: rules.format,
    legal: errors.length === 0,
    setsLegal: errors.every(e => TEAM_ONLY_CODES.has(e.code)),
    complete: sets.length === 6,
    errors,
    warnings,
    megas,
  };
}
