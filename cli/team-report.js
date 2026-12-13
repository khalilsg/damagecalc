#!/usr/bin/env node
/**
 * cli/team-report.js
 * Run a team against the most-used Pokémon in a bundled chaos usage file.
 *
 *   node cli/team-report.js teams/sunsand.txt
 *   node cli/team-report.js team.txt --format regmcbo3 --top 50 --json
 *   node cli/team-report.js team.txt --extra md-guesses.txt     # add assumed opponents
 *
 * Reads public/data/chaos/<prefix>.json from disk — no network needed.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Command } from 'commander';
import { parseSets } from '../src/parser.js';
import { KNOWN_FORMATS } from '../src/leadSelector/chaos.js';
import { buildMetaReport, parseWeightedSets } from '../src/metaReport.js';
import { matchFormatId } from '../src/formatMatch.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
// Smogon usage files (also served by the site), then files built from
// tournament team lists by scripts/import-limitless.js (CLI only).
const DATA_DIRS = [path.join(ROOT, 'public', 'data', 'chaos'), path.join(ROOT, 'data', 'limitless')];

const program = new Command();
program
  .name('team-report')
  .description('Score a team against the most-used Pokémon in a Champions format')
  .argument('[file]', 'team paste file (reads stdin when omitted)')
  .option('--format <prefix>', 'chaos file prefix or its ending, e.g. "regmcbo3" (default: newest bundled format)')
  .option('--top <n>', 'how many of the most-used Pokémon to test against (0 with --extra: extras only)', '40')
  .option('--extra <file>', 'extra opponents: Showdown-paste sets, each with a "Weight: N%" line (assumed share of teams)')
  .option('--json', 'print JSON instead of text')
  .option('--all', 'text mode: list every opponent, not only the problem ones')
  .parse(process.argv);

const opts = program.opts();
const [file] = program.args;

function die(msg) {
  if (opts.json) console.log(JSON.stringify({ error: msg }));
  else console.error(`Error: ${msg}`);
  process.exit(2);
}

const dataFiles = new Map();
for (const dir of DATA_DIRS) {
  if (!fs.existsSync(dir)) continue;
  for (const f of fs.readdirSync(dir)) if (f.endsWith('.json')) dataFiles.set(f.slice(0, -5), path.join(dir, f));
}

function pickPrefix(query) {
  const available = [...dataFiles.keys()];
  if (!query) {
    const known = KNOWN_FORMATS.map(f => f.prefix).find(p => available.includes(p));
    return known ?? available[0];
  }
  const { id, candidates } = matchFormatId(available, query);
  if (id) return id;
  if (candidates.length) die(`"${query}" matches several bundled formats: ${candidates.join(', ')}. Use one of those ids.`);
  die(`No usage data for "${query}". Available: ${available.join(', ')}. Run "npm run update-chaos" (Smogon) or "npm run import-limitless" (tournament team lists) to add more.`);
}

let extra = [];
if (opts.extra) {
  try { extra = parseWeightedSets(fs.readFileSync(opts.extra, 'utf8')); } catch (e) { die(`--extra: ${e.message}`); }
}
const top = Number(opts.top);
const minTop = extra.length ? 0 : 1;
if (!Number.isInteger(top) || top < minTop) die(`--top must be a whole number of at least ${minTop} (got "${opts.top}").`);

const prefix = pickPrefix(opts.format);
const chaos  = JSON.parse(fs.readFileSync(dataFiles.get(prefix), 'utf8'));
const text   = file ? fs.readFileSync(file, 'utf8') : fs.readFileSync(0, 'utf8');

let report;
try {
  const sets = parseSets(text);
  if (sets.length === 0) die('No Pokémon found in the paste.');
  report = buildMetaReport(sets, chaos, { top, extra });
} catch (e) { die(e.message); }

const info = chaos.info ?? {};
report.source = info.source === 'limitless'
  ? { kind: 'limitless', teams: info.teams, events: info.events?.length ?? 0, from: info.from, to: info.to,
      spreadSources: info.spreadSources, note: info.note }
  : { kind: 'smogon' };
// Say when a newer regulation has tournament data but this report doesn't use it.
const newer = !opts.format ? [...dataFiles.keys()].find(k => k.startsWith('limitless')) : null;
if (newer) report.notes = [`No --format given, so this uses Smogon's ${prefix}. Tournament team lists for a newer regulation are in ${newer}: add --format ${newer}.`];

if (opts.json) console.log(JSON.stringify(report, null, 2));
else printText(report);

function printText(r) {
  const pad = (s, n) => String(s).padEnd(n);
  const sample = r.source.kind === 'limitless'
    ? `${r.source.teams} tournament teams, ${r.source.from} to ${r.source.to}`
    : `${r.battles?.toLocaleString() ?? '?'} battles`;
  console.log(`${r.format} — top ${r.top} by usage (${sample})${r.extra ? ` + ${r.extra} extra opponent${r.extra === 1 ? '' : 's'} at assumed usage` : ''}`);
  if (r.skipped.length)
    console.log(`Skipped (the damage calc doesn't know them): ${r.skipped.map(s => `${s.name} ${s.usagePct}%`).join(', ')}`);
  console.log(`Team score: ${r.teamScore}/100   covered ${r.usageShare.covered}% · thin ${r.usageShare.thin}% · unanswered ${r.usageShare.unanswered}% (share of the opponents' combined usage)`);

  console.log('\nYour team');
  console.log(`  ${pad('Pokémon', 20)}${pad('Spe', 5)}${pad('answers', 9)}${pad('strong', 8)}${pad('faster than', 13)}OHKOed by`);
  const n = r.threats.length;
  for (const m of r.team)
    console.log(`  ${pad(m.name, 20)}${pad(m.speed, 5)}${pad(`${m.answers}/${n}`, 9)}${pad(m.strongAnswers, 8)}${pad(`${m.outspeedsUsagePct}%`, 13)}${m.ohkoedBy.length}`);

  const list = opts.all ? r.threats : r.threats.filter(t => t.status !== 'covered');
  console.log(`\n${opts.all ? 'All opponents' : `Problem opponents (${list.length})`}`);
  for (const t of list) {
    console.log(`  ${t.name}${t.source === 'extra' ? ' (extra)' : ''} — ${t.usagePct}% ${t.source === 'extra' ? 'assumed ' : ''}usage, ${t.status}${t.item ? `, ${t.item}` : ''}, Spe ${t.speed}`);
    console.log(`    assumed moves: ${t.moves.map(m => `${m.move} ${m.pct}%`).join(', ')}`);
    const best = [...t.answers].sort((a, b) => b.maxPct - a.maxPct)[0];
    if (best?.move) console.log(`    best hit: ${best.mon} ${best.move} ${best.minPct}–${best.maxPct}%`);
    if (t.ohkos.length) console.log(`    can OHKO (on its highest roll): ${t.ohkos.join(', ')}`);
    for (const a of t.answers.filter(a => a.quality !== 'none'))
      console.log(`    ${a.quality}: ${a.mon} ${a.move} ${a.minPct}–${a.maxPct}%, takes ${a.takesMove ?? '—'} ${a.takesMinPct}–${a.takesMaxPct}%${a.outspeeds ? ', faster' : ''}`);
  }

  if (Object.keys(r.notableMoves).length) {
    console.log('\nCommon in the top usage');
    for (const [move, users] of Object.entries(r.notableMoves)) console.log(`  ${move}: ${users.join(', ')}`);
  }
  if (r.megas.length > 1) console.log(`\nMegas on team: ${r.megas.join(', ')} (all may be brought; only one can Mega Evolve per battle)`);
  if (r.source.kind === 'limitless') {
    const counts = Object.values(r.source.spreadSources ?? {});
    const total = counts.reduce((a, b) => a + b, 0) || 1;
    const guessed = Math.round(100 * (r.source.spreadSources?.guess ?? 0) / total);
    console.log(`\nOpponent spreads are assumed: tournament team lists have no stat points. ${100 - guessed}% were borrowed from Smogon usage files, ${guessed}% guessed from the nature (mostly Pokémon the last regulation banned).`);
  }
  for (const n of r.notes ?? []) console.log(`\nNote: ${n}`);
  console.log('\nYour damage is judged on its lowest roll, theirs on its highest. Limits: docs/agent-tools.md');
}
