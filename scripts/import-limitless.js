#!/usr/bin/env node
/**
 * scripts/import-limitless.js
 *
 * Build a usage file for a regulation from Limitless tournament team lists,
 * for when Smogon's monthly stats haven't caught up (Reg M-D began in
 * December 2026; the first Smogon stats for it arrive in January).
 *
 *   npm run import-limitless                                   # Reg M-D since 2026-12-02
 *   npm run import-limitless -- --weight record --top-cut 8
 *   npm run import-limitless -- --named-only --sets-out md-sets.txt
 *
 * Writes data/limitless/limitlessvgc2026<reg>.json, shaped like the trimmed
 * chaos files in public/data/chaos/, and data/limitless/teams/<same>.json,
 * every team kept with its event, placing and win-loss record (for checking
 * the meta report against results; git-ignored, rebuilt by this script). So:
 *
 *   npm run team-report -- team.txt --format limitlessvgc2026regmd
 *
 * With --site it also writes public/data/chaos/<same>.json, trimmed like the
 * Smogon files (src/usageTrim.js), which the site serves as the
 * "VGC 2026 Reg MD (tournaments)" format. Only a default import can: every
 * event, every team weighted equally, the default output.
 *
 * Which events count. Limitless has no tag for a new regulation at first:
 * M-D events are tagged CUSTOM, M-C, or nothing. An event is used when it is
 * on or after --since, has team lists and at least --min-players players, and
 *   - its name says the regulation ("Reg M-D", "M-D", "MD"), or
 *   - (unless --named-only) its name gives no other regulation, at least 5%
 *     of its teams (and at least 2) use a Pokémon or item the previous
 *     regulation banned, and at least 90% of its teams are legal under this
 *     one (otherwise it is likely a custom ruleset).
 * Every team is run through the legality checker (stat points aside, since
 * Limitless lists have none) and illegal teams are left out.
 *
 * Spreads. Limitless lists have no stat points. Each Pokémon's weight is split
 * over every spread with its nature in the newest bundled Smogon file that has
 * one (in that file's proportions), or goes to a spread guessed from its
 * nature. Each entry's SpreadSources names the file every spread came from
 * ('guess' for guessed ones); info.spreadSources counts Pokémon by source.
 *
 * Privacy. Player names, usernames and countries are never written; only
 * placings and win-loss records are used, for --weight and --top-cut.
 *
 * Network. The Limitless API needs no key and allows 50 requests per 5
 * minutes; requests go one at a time and pause when the limit runs out.
 * Responses are cached in the OS temp folder (standings of events more than
 * three days old for 30 days, everything else for an hour); --refresh skips it.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Command } from 'commander';
import { Generations } from '@smogon/calc';
import { checkTeam } from '../src/legality.js';
import { resolveSpeciesExact, megaFormeFor } from '../src/calcEngine.js';
import { SMOGON_FORMATS } from '../src/leadSelector/chaos.js';
import { trimEntry } from '../src/usageTrim.js';
import { loadRules } from '../cli/lib/psData.js';
import {
  toId, nameMentionsReg, nameMentionsOtherReg, usesUnbanned, nameFixer, teamToSets,
  borrowSpreads, aggregateTeams, teamWeight, commonSetPaste,
} from '../src/limitless.js';

const ROOT      = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHAOS_DIR = path.join(ROOT, 'public', 'data', 'chaos');
const OUT_DIR   = path.join(ROOT, 'data', 'limitless');
const API       = 'https://play.limitlesstcg.com/api';
const CACHE_DIR = path.join(os.tmpdir(), 'kcalc-limitless-cache');
const HOUR = 3600 * 1000;
const DAY  = 24 * HOUR;

// Codes that only say the list has no stat points, which Limitless never gives.
const IGNORED_CODES = new Set(['no-stat-points']);
const MIN_LEGAL_SHARE = 0.9;      // unnamed events: share of teams legal under this regulation
const MIN_EVIDENCE_SHARE = 0.05;  // unnamed events: share of teams using newly legal things
const MIN_EVIDENCE_TEAMS = 2;

const program = new Command();
program
  .name('import-limitless')
  .description('Build a usage file from Limitless tournament team lists')
  .option('--reg <reg>', 'regulation tag, e.g. M-D', 'M-D')
  .option('--year <year>', 'VGC season in Showdown\'s format names', '2026')
  .option('--since <date>', 'first event date (YYYY-MM-DD)', '2026-12-02')
  .option('--until <date>', 'last event date (YYYY-MM-DD), default today')
  .option('--min-players <n>', 'skip smaller events', '16')
  .option('--named-only', 'only events whose name says the regulation (fewer requests)')
  .option('--weight <mode>', '"equal" (each team counts 1) or "record" (by win rate)', 'equal')
  .option('--top-cut <n>', 'only teams that placed in the top N of their event')
  .option('--out <file>', 'output file (default data/limitless/limitlessvgc2026<reg>.json)')
  .option('--sets-out <file>', 'also write the most common set of each top Pokémon as an --extra file')
  .option('--sets-top <n>', 'how many Pokémon --sets-out writes', '20')
  .option('--site', 'also write the trimmed copy the site serves (public/data/chaos/)')
  .option('--refresh', 'ignore the response cache')
  .parse(process.argv);
const opts = program.opts();

const reg = opts.reg.toUpperCase();
const regId = toId(reg);                                   // "md"
const prevReg = `${reg[0]}-${String.fromCharCode(reg.at(-1).charCodeAt(0) - 1)}`;   // "M-C"
const since = new Date(`${opts.since}T00:00:00Z`);
const until = opts.until ? new Date(`${opts.until}T23:59:59Z`) : new Date();
const minPlayers = Number(opts.minPlayers);
const topCut = opts.topCut ? Number(opts.topCut) : null;
if (opts.site && (topCut || opts.weight !== 'equal' || opts.namedOnly || opts.out || opts.until)) {
  console.error('--site only goes with a default import (no --top-cut, --weight record, --named-only, --out or --until): the site\'s file should describe every team.');
  process.exit(1);
}
if (!['equal', 'record'].includes(opts.weight)) fail(`--weight must be "equal" or "record".`);
if (Number.isNaN(since.getTime())) fail(`--since must be a date like 2026-12-02.`);

function fail(msg) { console.error(`Error: ${msg}`); process.exit(2); }
const log = (...a) => console.error(...a);

// ── HTTP with cache and rate limit ────────────────────────────────────────────

let remaining = Infinity, resetAt = 0, requests = 0;

async function api(pathAndQuery, ttl) {
  const file = path.join(CACHE_DIR, pathAndQuery.replace(/[^\w.-]/g, '_') + '.json');
  if (!opts.refresh) {
    try { if (Date.now() - fs.statSync(file).mtimeMs < ttl) return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* not cached */ }
  }
  if (remaining <= 1 && Date.now() < resetAt) {
    const wait = resetAt - Date.now() + 1000;
    log(`  rate limit reached; waiting ${Math.ceil(wait / 1000)}s`);
    await new Promise(r => setTimeout(r, wait));
  }
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${API}${pathAndQuery}`, { headers: { 'User-Agent': 'kcalc-import-limitless' } });
    requests++;
    // ratelimit: "50-in-5min"; r=49; t=300
    const rl = res.headers.get('ratelimit') ?? '';
    const r = rl.match(/r=(\d+)/), t = rl.match(/t=(\d+)/);
    if (r) remaining = Number(r[1]);
    if (t) resetAt = Date.now() + Number(t[1]) * 1000;
    if (res.status === 429 && attempt < 3) {
      const wait = (t ? Number(t[1]) : 60) * 1000 + 1000;
      log(`  HTTP 429; waiting ${Math.ceil(wait / 1000)}s`);
      await new Promise(r2 => setTimeout(r2, wait));
      continue;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${pathAndQuery}`);
    const body = await res.json();
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(body));
    return body;
  }
}

// ── Rules, names, spreads ─────────────────────────────────────────────────────

log(`Loading Pokémon Showdown rules for Reg ${reg} and ${prevReg}…`);
const year = opts.year;
const { rules, pokedex, formats } = await loadRules({ format: `vgc${year}reg${regId}` });
const prevFormat = formats.find(f => f.prefix === `gen9championsvgc${year}reg${toId(prevReg)}`);
const thisFormat = formats.find(f => f.prefix === `gen9championsvgc${year}reg${regId}`);
const unbanned = new Set((prevFormat?.banlist ?? []).map(toId).filter(id => !new Set((thisFormat?.banlist ?? []).map(toId)).has(id)));
log(`  ${unbanned.size} Pokémon and items banned in ${prevReg} are allowed in ${reg}.`);

// Cosmetic formes (Showdown lists them on the base species) count as the base.
const cosmeticBase = new Map();
for (const e of Object.values(pokedex)) for (const f of e.cosmeticFormes ?? []) cosmeticBase.set(toId(f), e.name);

const gen = Generations.get(9);
const allMoves = [...gen.moves].map(m => m.name);
const anyMove = nameFixer(allMoves);
const perSpecies = new Map();   // species → { ability, move } fixers over what it can have
function speciesFixers(species) {
  if (perSpecies.has(species)) return perSpecies.get(species);
  const sp = rules.species(species);
  const learnable = sp ? allMoves.filter(m => rules.canLearn(sp.id, toId(m)) === true) : [];
  const f = {
    ability: sp?.abilities?.length ? nameFixer(sp.abilities, 3, { prefix: true }) : null,
    move: learnable.length ? nameFixer(learnable, 2, { prefix: true }) : null,
  };
  perSpecies.set(species, f);
  return f;
}
const names = {
  species(raw) {
    const id = toId(raw);
    if (!id) return null;
    if (cosmeticBase.has(id)) return resolveSpeciesExact(cosmeticBase.get(id));
    const sp = rules.species(id);
    return sp ? resolveSpeciesExact(sp.name) ?? sp.name : resolveSpeciesExact(raw);
  },
  // A species written without the forme its Mega Stone needs ("Floette" @ Floettite).
  speciesForItem(name, item) {
    const stone = gen.items.get(toId(item))?.megaStone;
    if (!stone || stone[name]) return null;
    const base = gen.species.get(toId(name))?.baseSpecies ?? name;
    const fits = Object.keys(stone).filter(k => (gen.species.get(toId(k))?.baseSpecies ?? k) === base);
    return fits.length === 1 ? fits[0] : null;
  },
  item: nameFixer([...gen.items].map(i => i.name)),
  // Exact names pass; typos are fixed only against what the species can have.
  ability: (raw, species) => speciesFixers(species).ability?.(raw) ?? null,
  move: (raw, species) => {
    const exact = anyMove(raw);
    if (exact && toId(exact) === toId(raw)) return exact;
    return speciesFixers(species).move?.(raw) ?? exact;
  },
};
const baseOf = name => gen.species.get(toId(name))?.baseSpecies ?? name;

const spreadSources = SMOGON_FORMATS
  .map(f => f.prefix)
  .filter(p => p.includes('vgc'))          // doubles spreads only
  .filter(p => fs.existsSync(path.join(CHAOS_DIR, `${p}.json`)))
  .map(id => ({ id, data: JSON.parse(fs.readFileSync(path.join(CHAOS_DIR, `${id}.json`), 'utf8')).data }));
const offenseOf = key => {
  const s = gen.species.get(toId(key));
  return s && s.baseStats.spa > s.baseStats.atk ? 'spa' : 'atk';
};
const speciesKey = set => megaFormeFor(set.name, set.item) ?? set.name;

// ── Events ────────────────────────────────────────────────────────────────────

log(`Listing VGC events from ${opts.since}…`);
const events = [];
for (let page = 1; page <= 50; page++) {
  const list = await api(`/tournaments?game=VGC&limit=100&page=${page}`, HOUR);
  if (!Array.isArray(list) || list.length === 0) break;
  for (const t of list) {
    const date = new Date(t.date);
    if (date >= since && date <= until) events.push(t);
  }
  if (new Date(list.at(-1).date) < since) break;
}

const candidates = events.filter(t => {
  if ((t.players ?? 0) < minPlayers) return false;
  if (nameMentionsReg(t.name, reg) || t.format === reg) return true;
  if (opts.namedOnly || nameMentionsOtherReg(t.name, reg)) return false;
  return ['CUSTOM', prevReg, ''].includes(t.format ?? '');
});
log(`  ${events.length} events in range, ${candidates.length} to read (${candidates.filter(t => nameMentionsReg(t.name, reg)).length} named ${reg}).`);

// ── Teams ─────────────────────────────────────────────────────────────────────

const used = [];
const teams = [];
const teamRecords = [];   // every kept team with its record: no player names
const tally = { corrections: 0, illegalTeams: 0, skippedEvents: 0 };
const illegalReasons = {};
const correctionsSeen = {};

for (const [i, t] of candidates.entries()) {
  const old = Date.now() - new Date(t.date).getTime() > 3 * DAY;
  let standings;
  try { standings = await api(`/tournaments/${t.id}/standings`, old ? 30 * DAY : HOUR); }
  catch (e) { log(`  ${t.name}: ${e.message}; skipped`); tally.skippedEvents++; continue; }
  const withLists = (standings ?? []).filter(s => Array.isArray(s.decklist) && s.decklist.length);
  if (withLists.length === 0) continue;

  const converted = withLists.map(s => {
    const { sets, corrections, problems } = teamToSets(s.decklist, names);
    const report = checkTeam(sets, rules);
    const errors = report.errors.filter(e => !IGNORED_CODES.has(e.code));
    return { s, sets, corrections, problems, errors };
  });
  const named = nameMentionsReg(t.name, reg) || t.format === reg;
  const legalShare = converted.filter(c => c.errors.length === 0).length / converted.length;
  const evidenceTeams = converted.filter(c => usesUnbanned(c.sets, unbanned, baseOf)).length;
  const evidence = evidenceTeams >= MIN_EVIDENCE_TEAMS && evidenceTeams / converted.length >= MIN_EVIDENCE_SHARE;
  if (!named && !(evidence && legalShare >= MIN_LEGAL_SHARE)) continue;

  let kept = 0;
  for (const c of converted) {
    if (c.errors.length) {
      tally.illegalTeams++;
      for (const e of c.errors) illegalReasons[e.code] = (illegalReasons[e.code] ?? 0) + 1;
      continue;
    }
    if (topCut && !(c.s.placing <= topCut)) continue;
    for (const fix of c.corrections) { tally.corrections++; correctionsSeen[fix] = (correctionsSeen[fix] ?? 0) + 1; }
    teams.push({ sets: c.sets, weight: teamWeight(c.s, opts.weight) });
    teamRecords.push({
      event: t.id, date: t.date.slice(0, 10), players: t.players,
      placing: c.s.placing ?? null, drop: c.s.drop ?? null,
      record: { wins: c.s.record?.wins ?? 0, losses: c.s.record?.losses ?? 0, ties: c.s.record?.ties ?? 0 },
      team: c.sets.map(set => ({ species: speciesKey(set), name: set.name, item: set.item ?? null, ability: set.ability ?? null, nature: set.nature, moves: set.moves })),
    });
    kept++;
  }
  used.push({ id: t.id, name: t.name, date: t.date.slice(0, 10), players: t.players, teams: kept,
    why: named ? 'named' : 'unbanned-content' });
  log(`  [${i + 1}/${candidates.length}] ${t.name}: ${kept} teams${named ? '' : ' (found by content)'}`);
}

if (teams.length === 0) fail('No legal team lists found. Try an earlier --since or a lower --min-players.');

// ── Aggregate and write ───────────────────────────────────────────────────────

const agg = aggregateTeams(teams, {
  key: speciesKey,
  spread: (key, nature) => borrowSpreads(key, nature, spreadSources, offenseOf(key)),
});

const metagame = `limitlessvgc${year}reg${regId}`;
const out = {
  info: {
    metagame,
    source: 'limitless',
    regulation: reg,
    'number of battles': null,
    teams: agg.teams,
    from: opts.since,
    to: until.toISOString().slice(0, 10),
    weight: opts.weight,
    topCut,
    minPlayers,
    namedOnly: !!opts.namedOnly,
    spreadSources: agg.spreadSources,
    corrections: tally.corrections,
    illegalTeamsDropped: tally.illegalTeams,
    illegalReasons,
    generated: new Date().toISOString(),
    events: used,
    note: 'Limitless team lists have no stat points: spreads come from Smogon usage files of earlier regulations, matched by nature, or are guessed from the nature (each entry\'s SpreadSources says which).',
  },
  data: agg.data,
};

const outFile = opts.out ?? path.join(OUT_DIR, `${metagame}.json`);
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify(out));

const teamsFile = path.join(path.dirname(outFile), 'teams', `${metagame}.json`);
fs.mkdirSync(path.dirname(teamsFile), { recursive: true });
fs.writeFileSync(teamsFile, JSON.stringify({
  info: { metagame, regulation: reg, from: opts.since, to: out.info.to, teams: teamRecords.length, events: used.length,
    note: 'Every kept team list with its event, placing and win-loss record. No player names, usernames or countries. Spreads are not included: the lists have none.' },
  teams: teamRecords,
}));

if (opts.site) {
  const site = {
    info: {
      metagame, source: 'limitless', regulation: reg, 'number of battles': null,
      // The last event used, not today: a rerun with no new events then writes
      // the same bytes, so the weekly refresh has nothing to publish.
      teams: agg.teams, events: used.length, from: opts.since,
      to: used.reduce((a, e) => (e.date > a ? e.date : a), opts.since),
      spreadSources: agg.spreadSources,
      note: 'Tournament team lists from Limitless. They have no stat points: spreads are borrowed from Smogon usage of earlier regulations, matched by nature, or guessed from the nature.',
    },
    data: Object.fromEntries(Object.entries(agg.data).map(([name, e]) => [name, trimEntry(e)])),
  };
  const siteFile = path.join(CHAOS_DIR, `${metagame}.json`);
  fs.writeFileSync(siteFile, JSON.stringify(site));
  log(`Wrote ${path.relative(ROOT, siteFile)} for the site.`);
}

if (opts.setsOut) {
  const display = (kind, id) => (kind === 'item' ? gen.items.get(id)?.name
    : kind === 'move' ? gen.moves.get(id)?.name : gen.abilities.get(id)?.name) ?? id;
  const top = Object.entries(agg.data).slice(0, Number(opts.setsTop));
  const header = `# Most common set of the top ${top.length} Pokémon in ${agg.teams} Limitless Reg ${reg} team lists (${opts.since} to ${out.info.to}).\n# Weights are each Pokémon's share of teams. Spreads are borrowed or guessed: edit before relying on them.\n\n`;
  fs.writeFileSync(opts.setsOut, header + top.map(([name, e]) => commonSetPaste(name, e, display)).join('\n\n') + '\n');
  log(`Wrote ${opts.setsOut}`);
}

log(`\nWrote ${path.relative(ROOT, outFile)}: ${agg.teams} teams from ${used.length} events, ${Object.keys(agg.data).length} species.`);
log(`Wrote ${path.relative(ROOT, teamsFile)}: ${teamRecords.length} teams with records.`);
log(`  ${tally.illegalTeams} illegal teams left out ${JSON.stringify(illegalReasons)}; ${tally.corrections} typos corrected; ${requests} API requests.`);
log(`  spreads: ${JSON.stringify(agg.spreadSources)}`);
const topFixes = Object.entries(correctionsSeen).sort((a, b) => b[1] - a[1]).slice(0, 8);
if (topFixes.length) log(`  most common corrections: ${topFixes.map(([f, n]) => `${f} (${n})`).join('; ')}`);
