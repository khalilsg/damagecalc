#!/usr/bin/env node
/**
 * cli/team-report.js
 * Run a team against the most-used Pokémon in a usage file.
 *
 *   node cli/team-report.js teams/sunsand.txt
 *   node cli/team-report.js team.txt --format regmcbo3 --top 50 --json
 *   node cli/team-report.js team.txt --format regmd                # tournament team lists
 *   node cli/team-report.js team.txt --extra md-guesses.txt        # add assumed opponents
 *
 * Reads usage files from disk (see cli/lib/usageData.js) — no network needed.
 */

import fs from 'node:fs';
import { Command } from 'commander';
import { parseSets } from '../src/parser.js';
import { buildMetaReport, parseWeightedSets } from '../src/metaReport.js';
import { usageFiles, pickUsageId, loadUsage, newerTournamentData, describeSample } from './lib/usageData.js';

const program = new Command();
program
  .name('team-report')
  .description('Score a team against the most-used Pokémon in a Champions format')
  .argument('[file]', 'team paste file (reads stdin when omitted)')
  .option('--format <id>', 'usage file id or its ending, e.g. "regmcbo3" or "regmd" (default: newest bundled Smogon format)')
  .option('--top <n>', 'how many of the most-used Pokémon to test against (0 with --extra: extras only)', '40')
  .option('--extra <file>', 'extra opponents: Showdown-paste sets, each with a "Weight: N%" line (assumed share of teams)')
  .option('--mega-rule <rule>', 'with 2+ Megas: "evolve" (one Mega Evolution per battle, as Showdown enforces; default) or "bring" (one Mega per bring)', 'evolve')
  .option('--rolls <rule>', '"likely" (median roll; default) or "strict" (your lowest roll against their highest)', 'likely')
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

let files, prefix, usage;
try {
  files = usageFiles();
  prefix = pickUsageId(opts.format, files);
  usage = loadUsage(prefix, files);
} catch (e) { die(e.message); }
const chaos = usage.chaos;
const text  = file ? fs.readFileSync(file, 'utf8') : fs.readFileSync(0, 'utf8');

let extra = [];
if (opts.extra) {
  try { extra = parseWeightedSets(fs.readFileSync(opts.extra, 'utf8')); } catch (e) { die(`--extra: ${e.message}`); }
}
const top = Number(opts.top);
const minTop = extra.length ? 0 : 1;
if (!Number.isInteger(top) || top < minTop) die(`--top must be a whole number of at least ${minTop} (got "${opts.top}").`);

let report;
try {
  const sets = parseSets(text);
  if (sets.length === 0) die('No Pokémon found in the paste.');
  report = buildMetaReport(sets, chaos, { top, extra, rolls: opts.rolls, megaRule: opts.megaRule });
} catch (e) { die(e.message); }

report.source = usage.source;
// Say when a newer regulation has tournament data but this report doesn't use it.
const newer = !opts.format ? newerTournamentData(files) : null;
if (newer) report.notes = [`No --format given, so this uses Smogon's ${prefix}. Tournament team lists for a newer regulation are in ${newer}: add --format ${newer}.`];

if (opts.json) console.log(JSON.stringify(report, null, 2));
else printText(report);

function printText(r) {
  const pad = (s, n) => String(s).padEnd(n);
  const sample = describeSample(r.source);
  console.log(`${r.format} — top ${r.top} by usage (${sample})${r.extra ? ` + ${r.extra} extra opponent${r.extra === 1 ? '' : 's'} at assumed usage` : ''}`);
  if (r.skipped.length)
    console.log(`Skipped (the damage calc doesn't know them): ${r.skipped.map(s => `${s.name} ${s.usagePct}%`).join(', ')}`);
  console.log(`Team score: ${r.teamScore}/100   covered ${r.usageShare.covered}% · thin ${r.usageShare.thin}% · unanswered ${r.usageShare.unanswered}% (share of the opponents' combined usage)`);

  console.log('\nYour team');
  console.log(`  ${pad('Pokémon', 20)}${pad('Spe', 5)}${pad('answers', 9)}${pad('strong', 8)}${pad('faster than', 13)}OHKOed by (guaranteed / likely / possible)`);
  const n = r.threats.length;
  for (const m of r.team)
    console.log(`  ${pad(m.name, 20)}${pad(m.speed, 5)}${pad(`${m.answers}/${n}`, 9)}${pad(m.strongAnswers, 8)}${pad(`${m.outspeedsUsagePct}%`, 13)}${['guaranteed', 'likely', 'possible'].map(k => m.ohkoedBy.filter(o => o.ko === k).length).join(' / ')}`);

  const list = opts.all ? r.threats : r.threats.filter(t => t.status !== 'covered');
  console.log(`\n${opts.all ? 'All opponents' : `Problem opponents (${list.length})`}`);
  for (const t of list) {
    console.log(`  ${t.name}${t.source === 'extra' ? ' (extra)' : ''} — ${t.usagePct}% ${t.source === 'extra' ? 'assumed ' : ''}usage, ${t.status}${t.item ? `, ${t.item}` : ''}, Spe ${t.speed}`);
    console.log(`    assumed moves: ${t.moves.map(m => `${m.move} ${m.pct}%`).join(', ')}`);
    const best = [...t.answers].sort((a, b) => b.maxPct - a.maxPct)[0];
    if (best?.move) console.log(`    best hit on it: ${best.mon} ${best.move} ${best.minPct}–${best.maxPct}%${best.ko ? ` (${best.ko} OHKO)` : ''}`);
    if (t.ohkos.length) console.log(`    it OHKOs: ${t.ohkos.map(o => `${o.name} (${o.ko}${o.ko === 'guaranteed' ? '' : ` ${o.chance}%`}${o.uncommonMove ? `, needs ${o.move}, on ${o.movePct}% of its sets` : ''})`).join(', ')}`);
    for (const a of t.answers.filter(a => a.quality !== 'none'))
      console.log(`    ${a.quality}: ${a.mon} ${a.move} ${a.minPct}–${a.maxPct}%${a.ko ? ` (${a.ko} OHKO)` : ''}, takes ${a.takesMove ?? '—'} ${a.takesMinPct}–${a.takesMaxPct}%${a.outspeeds ? ', faster' : ''}`);
  }

  if (Object.keys(r.notableMoves).length) {
    console.log('\nCommon in the top usage');
    for (const [move, users] of Object.entries(r.notableMoves)) console.log(`  ${move}: ${users.join(', ')}`);
  }
  if (r.megaScenarios) {
    console.log(`\nMegas: ${r.megas.join(', ')}. Rule: ${r.megaRule === 'evolve' ? 'one Mega Evolution per battle; the others play as their base forme' : 'one Mega per bring; the others sit out'} (--mega-rule).`);
    console.log(`  Score by which Mega evolves: ${r.megaScenarios.map(s => `${s.mega} ${s.teamScore}`).join(', ')}. This report uses ${r.playsMega}.`);
    const swing = r.threats.filter(t => t.betterWith?.length);
    if (swing.length) console.log(`  Handled better with another Mega: ${swing.map(t => `${t.name} (${t.betterWith.map(b => `${b.status} with ${b.mega}`).join(', ')})`).join('; ')}`);
  }
  if (r.source.kind === 'limitless') {
    const counts = Object.values(r.source.spreadSources ?? {});
    const total = counts.reduce((a, b) => a + b, 0) || 1;
    const guessed = Math.round(100 * (r.source.spreadSources?.guess ?? 0) / total);
    console.log(`\nOpponent spreads are assumed: tournament team lists have no stat points. ${100 - guessed}% were borrowed from Smogon usage files, ${guessed}% guessed from the nature (mostly Pokémon the last regulation banned).`);
  }
  for (const n of r.notes ?? []) console.log(`\nNote: ${n}`);
  console.log(r.rolls === 'strict'
    ? '\nAnswers judged strictly: your lowest roll against their highest. Limits: docs/agent-tools.md'
    : '\nAnswers judged on the likely outcome (median roll; an OHKO counts when at least half the rolls KO). --rolls strict for worst case. Limits: docs/agent-tools.md');
}
