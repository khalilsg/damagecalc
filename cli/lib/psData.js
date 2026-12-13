/**
 * cli/lib/psData.js
 *
 * Node-side loader for the Pokémon Showdown data the legality checker needs,
 * and the builder that turns it into the `rules` object src/legality.js takes.
 *
 * Everything comes from the smogon/pokemon-showdown repository on GitHub and
 * is cached on disk for a day (in the OS temp folder), so repeated runs in one
 * session don't refetch several megabytes each time.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { toId } from '../../src/legality.js';
import { matchFormatId } from '../../src/formatMatch.js';

const RAW = 'https://raw.githubusercontent.com/smogon/pokemon-showdown/master';
const CACHE_DIR = path.join(os.tmpdir(), 'kcalc-ps-cache');
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

async function fetchText(relPath, { refresh = false } = {}) {
  const file = path.join(CACHE_DIR, relPath.replace(/[^\w.]/g, '_'));
  if (!refresh) {
    try {
      const stat = fs.statSync(file);
      if (Date.now() - stat.mtimeMs < CACHE_TTL_MS) return fs.readFileSync(file, 'utf8');
    } catch { /* not cached */ }
  }
  let res;
  try {
    res = await fetch(`${RAW}/${relPath}`);
  } catch (e) {
    // Offline: a stale copy is better than nothing.
    if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8');
    throw new Error(`Could not reach GitHub for ${relPath}: ${e.message}`);
  }
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${relPath}`);
  const text = await res.text();
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  fs.writeFileSync(file, text);
  return text;
}

/** Evaluate a PS data file that is a single plain object literal. */
function evalObjectLiteral(text) {
  const start = text.indexOf('{', text.indexOf('='));
  const end   = text.lastIndexOf('}');
  return new Function(`return ${text.slice(start, end + 1)}`)();
}

/**
 * Split a PS data file into its top-level entries without evaluating it
 * (items.ts has TypeScript in method bodies, so it can't be eval'd).
 * Top-level entries are indented with exactly one tab.
 */
function topLevelEntries(text) {
  const marks = [];
  const re = /^\t(\w+):\s*\{/gm;
  let m;
  while ((m = re.exec(text))) marks.push({ id: m[1], idx: m.index });
  return marks.map((mark, i) => ({
    id: mark.id,
    body: text.slice(mark.idx, marks[i + 1]?.idx ?? text.length),
  }));
}

// ── Formats ───────────────────────────────────────────────────────────────────

/** Read the quoted strings out of a `key: [ ... ]` array in a format block. */
function stringArray(body, key) {
  const block = body.match(new RegExp(`\\b${key}:\\s*\\[([\\s\\S]*?)\\]`))?.[1] ?? '';
  return [...block.matchAll(/'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"/g)].map(b => b[1] ?? b[2]);
}

/**
 * Champions formats from config/formats.ts, in file order (current ones first).
 * @returns {{ name, prefix, mod, ruleset: string[], banlist: string[], flatRules: boolean }[]}
 */
export function parseChampionsFormats(formatsText) {
  const out = [];
  const re = /name:\s*"(\[Gen 9 Champions\][^"]*)"/g;
  let m;
  while ((m = re.exec(formatsText))) {
    // The format's block runs to the next "\n\t}," at one-tab indent.
    const end  = formatsText.indexOf('\n\t},', m.index);
    const body = formatsText.slice(m.index, end === -1 ? undefined : end);
    const mod  = body.match(/mod:\s*'([^']+)'/)?.[1] ?? 'champions';
    const ruleset = stringArray(body, 'ruleset');
    const banlist = stringArray(body, 'banlist');
    out.push({ name: m[1], prefix: toId(m[1]), mod, ruleset, banlist, flatRules: ruleset.includes('Flat Rules') });
  }
  return out;
}

/**
 * The formats this checker can judge: the ones built directly on Flat Rules
 * (VGC and BSS). Others (OU, Draft, Hackmons…) ban by tier or change the
 * rules in ways src/legality.js does not model.
 */
export function supportedFormats(formats) {
  return formats.filter(f => f.flatRules && !f.ruleset.some(r => r.startsWith('[')));
}

/**
 * Pick a format by chaos prefix, full name, or a loose label ("reg m-d bo3").
 * With no query, returns the first VGC format in the file — the current
 * regulation. Throws when the label fits several formats equally well.
 * @returns {object|null}  null when nothing matches
 */
export function pickFormat(formats, query) {
  if (!query) return formats.find(f => /VGC/.test(f.name)) ?? formats[0] ?? null;
  const { id, candidates } = matchFormatId(formats.map(f => f.prefix), query);
  if (id) return formats.find(f => f.prefix === id);
  if (candidates.length) throw new Error(`"${query}" matches several formats: ${candidates.join(', ')}. Use one of those ids.`);
  return null;
}

// ── Rules builder ─────────────────────────────────────────────────────────────

// Forms that only exist in @smogon/calc or on this site, mapped to the PS id.
const FORM_ID_ALIASES = { aegislashboth: 'aegislash' };

// Formes with no learnset of their own fall back to the base species.
const FLAT_RULES_BANNED_TAGS = ['Mythical', 'Restricted Legendary'];

/**
 * Load PS data and build the `rules` object for src/legality.js.
 *
 * @param {object} opts
 * @param {string} [opts.format]   chaos prefix / name / label; default: current VGC regulation
 * @param {boolean} [opts.refresh] bypass the disk cache
 * @param {(name: string) => string|null} [opts.resolveAlias]  site alias / typo resolver
 * @returns {Promise<{ rules, format, formats, pokedex, notes: string[] }>}
 */
export async function loadRules({ format: formatQuery, refresh = false, resolveAlias } = {}) {
  const opt = { refresh };
  const [formatsText, pokedexText, learnsetsText, formatsDataText, baseItemsText, modItemsText, movesText] =
    await Promise.all([
      fetchText('config/formats.ts', opt),
      fetchText('data/pokedex.ts', opt),
      fetchText('data/mods/champions/learnsets.ts', opt),
      fetchText('data/mods/champions/formats-data.ts', opt),
      fetchText('data/items.ts', opt),
      fetchText('data/mods/champions/items.ts', opt),
      fetchText('data/moves.ts', opt),
    ]);

  const allFormats = parseChampionsFormats(formatsText);
  const formats = supportedFormats(allFormats);
  // Match against every Champions format, so "ou" is refused by name rather
  // than quietly matched to some supported format.
  const format = formatQuery ? pickFormat(allFormats, formatQuery) : pickFormat(formats);
  if (format && !formats.includes(format))
    throw new Error(`${format.name} is not a Flat Rules format; only VGC and BSS formats can be checked. Run --list-formats.`);
  if (!format) {
    const list = formats.map(f => `  ${f.prefix}  (${f.name})`).join('\n');
    throw new Error(`No supported Champions format matches "${formatQuery}". Only Flat Rules formats (VGC, BSS) can be checked:\n${list}`);
  }

  const notes = [];
  if (format.mod !== 'champions')
    notes.push(`${format.name} runs on the "${format.mod}" rules snapshot; this check uses current Champions data, which may differ slightly.`);

  const pokedex = evalObjectLiteral(pokedexText);
  return {
    pokedex,
    rules: buildRules({
      format,
      pokedex,
      learnsets:   evalObjectLiteral(learnsetsText),
      formatsData: evalObjectLiteral(formatsDataText),
      baseItems:   parseItems(baseItemsText),
      modItems:    parseItems(modItemsText),
      moves:       parseMoveNames(movesText),
      resolveAlias,
    }),
    format,
    formats,
    notes,
  };
}

/**
 * items.ts → Map(id → { name, nonstandard: string|null|undefined, megaStone: object|null })
 * megaStone maps a base species to the Mega forme the stone turns it into.
 */
export function parseItems(text) {
  const map = new Map();
  for (const { id, body } of topLevelEntries(text)) {
    const ns = body.match(/^\t\tisNonstandard:\s*(null|"[^"]*"|'[^']*')/m)?.[1];
    const stone = body.match(/^\t\tmegaStone:\s*\{([^}]*)\}/m)?.[1];
    map.set(id, {
      name: body.match(/^\t\tname:\s*"([^"]+)"/m)?.[1] ?? null,
      nonstandard: ns === undefined ? undefined : ns === 'null' ? null : ns.slice(1, -1),
      megaStone: stone ? Object.fromEntries([...stone.matchAll(/"([^"]+)":\s*"([^"]+)"/g)].map(p => [p[1], p[2]])) : null,
    });
  }
  return map;
}

/** moves.ts → Map(id → display name) */
export function parseMoveNames(text) {
  const map = new Map();
  for (const { id, body } of topLevelEntries(text)) {
    const name = body.match(/^\t\tname:\s*"([^"]+)"/m)?.[1];
    if (name) map.set(id, name);
  }
  return map;
}

/**
 * Build `rules` from already-parsed data. Exported so tests can feed it
 * small hand-built tables.
 */
export function buildRules({ format, pokedex, learnsets, formatsData, baseItems, modItems, moves, resolveAlias }) {
  const banned = new Set((format.banlist ?? []).map(toId));
  const label  = format.name.replace('[Gen 9 Champions] ', '');

  function dexEntry(name) {
    let id = toId(name);
    id = FORM_ID_ALIASES[id] ?? id;
    if (pokedex[id]) return { id, entry: pokedex[id] };
    const alias = resolveAlias?.(name);
    if (alias) {
      id = FORM_ID_ALIASES[toId(alias)] ?? toId(alias);
      if (pokedex[id]) return { id, entry: pokedex[id] };
    }
    return null;
  }

  function speciesLegality(id, entry) {
    // A forme without its own formats-data row inherits its base species' row.
    const row = formatsData[id] ?? formatsData[toId(entry.baseSpecies ?? '')];
    if (!row) return { legal: false, reason: 'not in the Champions roster' };
    if (row.isNonstandard) return { legal: false, reason: 'not in the Champions roster' };
    const tag = (entry.tags ?? []).find(t => FLAT_RULES_BANNED_TAGS.includes(t));
    if (tag) return { legal: false, reason: `${tag} Pokémon are banned by Flat Rules` };
    return { legal: true, reason: null };
  }

  /** Every learnset that applies to a species: its own, its base forme's, and its pre-evolutions'. */
  function learnsetChain(id) {
    const chain = [];
    const seen = new Set();
    let cur = id;
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      if (learnsets[cur]?.learnset) chain.push(learnsets[cur].learnset);
      const e = pokedex[cur];
      if (!e) break;
      const base = toId(e.changesFrom ?? (e.forme ? e.baseSpecies : ''));
      if (base && !seen.has(base) && learnsets[base]?.learnset) { chain.push(learnsets[base].learnset); seen.add(base); }
      cur = toId(e.prevo ?? (base ? pokedex[base]?.prevo : '') ?? '');
    }
    return chain;
  }

  return {
    format: label,

    species(name) {
      const hit = dexEntry(name);
      if (!hit) return null;
      const { id, entry } = hit;
      const isMega = /(^|-)(Mega|Primal)/.test(entry.forme ?? '');   // "Mega-Y", and "F-Mega" (Meowstic)
      const base   = entry.baseSpecies ? pokedex[toId(entry.baseSpecies)] : null;
      const abilities = Object.values(entry.abilities ?? {});
      // Pastes for a Mega usually list the ability it has before Mega Evolving.
      if (isMega && base) for (const a of Object.values(base.abilities ?? {})) if (!abilities.includes(a)) abilities.push(a);
      return {
        id,
        name: entry.name,
        baseSpecies: entry.baseSpecies ?? entry.name,
        isMega,
        requiredItems: entry.requiredItems ?? (entry.requiredItem ? [entry.requiredItem] : []),
        abilities,
        ...speciesLegality(id, entry),
      };
    },

    canLearn(id, moveId) {
      const chain = learnsetChain(id);
      if (chain.length === 0) return null;
      return chain.some(ls => Object.hasOwn(ls, moveId));
    },

    move(name) {
      const id = toId(name);
      return moves.has(id) ? { id, name: moves.get(id) } : null;
    },

    item(name) {
      const id = toId(name);
      const base = baseItems.get(id);
      const mod  = modItems.get(id);
      if (!base && !mod) return null;
      // The Champions items file is a diff over base Gen 9: an explicit
      // isNonstandard there wins (null re-enables, "Past" bans).
      const ns = mod && mod.nonstandard !== undefined ? mod.nonstandard : base?.nonstandard;
      return {
        id,
        name: base?.name ?? mod?.name ?? name,
        legal: !ns,
        reason: ns ? 'not available in Champions' : null,
        megaStone: mod?.megaStone ?? base?.megaStone ?? null,
      };
    },

    isBanned: name => banned.has(toId(name)),
  };
}
