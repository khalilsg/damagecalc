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
import { buildMetaReport, parseWeightedSets, spreadText } from '../src/metaReport.js';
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
  const list = xs => xs.length ? xs.join(', ') : 'none';
  const sum = xs => Math.round(xs.reduce((a, x) => a + x.usagePct, 0) * 10) / 10;
  const S = r.summary;
  console.log(`${r.format} — top ${r.top} by usage (${describeSample(r.source)})${r.extra ? ` + ${r.extra} extra opponent${r.extra === 1 ? '' : 's'} at assumed usage` : ''}`);
  if (r.skipped.length)
    console.log(`Skipped (the damage calc doesn't know them): ${r.skipped.map(s => `${s.name} ${s.usagePct}%`).join(', ')}`);
  if (r.playsMega) console.log(`Two or more Megas: shown with ${r.playsMega} as the one that Mega Evolves (see the end).`);

  // ── Facts first ──
  console.log(`\nUnanswered (${S.unanswered.length}; combined usage ${sum(S.unanswered)}%): ${list(S.unanswered.map(t => `${t.name} ${t.usagePct}%`))}`);
  console.log(`Thin, a single answer or only "ok" ones (${S.thin.length}): ${list(S.thin.map(t => `${t.name} ${t.usagePct}% (${t.answeredBy.join(', ')})`))}`);
  console.log('\nOpponents that OHKO two or more of your team (guaranteed or likely):');
  if (!S.bigThreats.length) console.log('  none');
  for (const b of S.bigThreats.slice(0, 10))
    console.log(`  ${pad(b.name, 20)}${pad(`${b.usagePct}%`, 7)}${b.ohkos.map(o => `${o.name}${o.ko === 'likely' ? ` (${o.chance}%)` : ''}${o.uncommonMove ? ` [${o.move} ${o.movePct}%]` : ''}`).join(', ')}`);
  if (S.bigThreats.length > 10) console.log(`  …and ${S.bigThreats.length - 10} more (--json)`);

  console.log('\nYour team: speed, and OHKOs both ways (guaranteed or likely)');
  console.log(`  ${pad('Pokémon', 20)}${pad('Spe', 5)}${pad('faster than', 13)}${pad('OHKOs', 7)}OHKOed by`);
  S.ohkoTable.forEach((row, k) => {
    const sp = S.speed.yours[k];
    const by = row.ohkoedBy.length ? `: ${row.ohkoedBy.slice(0, 6).join(', ')}${row.ohkoedBy.length > 6 ? ', …' : ''}` : '';
    console.log(`  ${pad(row.name, 20)}${pad(sp.speed, 5)}${pad(`${sp.fasterThanUsagePct}%`, 13)}${pad(row.ohkos.length, 7)}${row.ohkoedBy.length}${by}`);
  });
  console.log(`  Faster than your whole team: ${list(S.speed.fasterThanAll.map(t => `${t.name} ${t.speed}`))}  (raw speed; Tailwind and Trick Room not simulated)`);
  if (S.spreadSensitive.length) {
    console.log(`\nOHKOs on some of the opponent's common spreads but not others (${S.spreadSensitive.length}): damage over its spreads, OHKO chance weighted by spread share`);
    const ss = S.spreadSensitive;
    for (const x of ss.slice(0, 10))
      console.log(`  ${x.attacker} ${x.move} → ${x.defender} (${x.opponentUsagePct}%): ${x.minPct}–${x.maxPct}%, OHKO ${x.koChance}% (${x.koChanceMin}–${x.koChanceMax}% by spread)`);
    if (ss.length > 10) console.log(`  …and ${ss.length - 10} more (--json)`);
  }

  // ── Detail ──
  const detail = opts.all ? r.threats : r.threats.filter(t => t.status !== 'covered');
  console.log(`\n${opts.all ? 'All opponents' : `Unanswered and thin opponents in detail (${detail.length})`}`);
  for (const t of detail) {
    console.log(`  ${t.name}${t.source === 'extra' ? ' (extra)' : ''} — ${t.usagePct}% ${t.source === 'extra' ? 'assumed ' : ''}usage, ${t.status}${t.item ? `, ${t.item}` : ''}${t.ability ? `, ${t.ability}` : ''}, Spe ${t.speed}`);
    console.log(`    assumed moves: ${t.moves.map(m => `${m.move} ${m.pct}%`).join(', ')}`);
    if (t.spreads.length && t.source !== 'extra') {
      const cover = Math.round(t.spreads.reduce((a, x) => a + x.sharePct, 0));
      console.log(`    spreads (judged on the first; damage also run on the rest, ${cover}% of its sets): ${t.spreads.map(x => `${spreadText(x)} ${x.sharePct}% [${x.sourceLabel}]`).join('; ')}`);
    }
    const across = x => x ? ` [all spreads ${x.minPct}–${x.maxPct}%${x.koChanceMax > 0 ? `, OHKO ${x.koChance}%` : ''}]` : '';
    const best = [...t.answers].sort((a, b) => b.medPct - a.medPct)[0];
    if (best?.move) console.log(`    best hit on it: ${best.mon} ${best.move} ${best.minPct}–${best.maxPct}%${best.ko ? ` (${best.ko} OHKO)` : ''}${across(best.acrossSpreads?.out)}`);
    if (t.ohkos.length) console.log(`    it OHKOs: ${t.ohkos.map(o => `${o.name} (${o.ko}${o.ko === 'guaranteed' ? '' : ` ${o.chance}%`}${o.uncommonMove ? `, needs ${o.move}, on ${o.movePct}% of its sets` : ''})`).join(', ')}`);
    for (const a of t.answers.filter(a => a.quality !== 'none'))
      console.log(`    ${a.quality}: ${a.mon} ${a.move} ${a.minPct}–${a.maxPct}%${a.ko ? ` (${a.ko} OHKO)` : ''}${across(a.acrossSpreads?.out)}, takes ${a.takesMove ?? '—'} ${a.takesMinPct}–${a.takesMaxPct}%${across(a.acrossSpreads?.taken)}${a.outspeeds ? (a.acrossSpreads && !a.acrossSpreads.outspeedsAll ? ', faster than its most-used spread only' : ', faster') : ''}`);
    if (t.betterWith?.length) console.log(`    with another Mega: ${t.betterWith.map(b => `${b.status} with ${b.mega}`).join(', ')}`);
  }

  if (Object.keys(r.notableMoves).length) {
    console.log('\nSpeed control and Fake Out common in the top usage');
    for (const [move, users] of Object.entries(r.notableMoves)) console.log(`  ${move}: ${users.join(', ')}`);
  }
  if (r.megaScenarios) {
    console.log(`\nMegas: ${r.megas.join(', ')}. Rule: ${r.megaRule === 'evolve' ? 'one Mega Evolution per battle; the others play as their base forme' : 'one Mega per bring; the others sit out'} (--mega-rule).`);
    for (const sc of r.megaScenarios) console.log(`  ${sc.mega} evolves: unanswered ${list(sc.unanswered)}; rough score ${sc.teamScore}`);
  }
  if (r.source.kind === 'limitless') {
    const counts = Object.values(r.source.spreadSources ?? {});
    const total = counts.reduce((a, b) => a + b, 0) || 1;
    const guessed = Math.round(100 * (r.source.spreadSources?.guess ?? 0) / total);
    console.log(`\nOpponent spreads are assumed: tournament team lists have no stat points. For ${100 - guessed}% of Pokémon, spreads were borrowed by nature from Smogon usage files of earlier regulations; ${guessed}% were guessed from the nature (mostly Pokémon the last regulation banned). Smogon files keep only each Pokémon's 5 most-used spreads, so the shares are of those: on the ladder they often cover well under half of its sets. Each opponent's spreads and sources are listed above (--all for every opponent).`);
  }
  for (const n of r.notes ?? []) console.log(`\nNote: ${n}`);
  console.log(r.rolls === 'strict'
    ? '\nAnswers judged strictly: your lowest roll against their highest.'
    : '\nAnswers judged on the likely outcome (median roll; an OHKO counts when at least half the rolls KO). --rolls strict for worst case.');
  console.log(`Covered ${r.usageShare.covered}% · thin ${r.usageShare.thin}% · unanswered ${r.usageShare.unanswered}% of the opponents' combined usage.`);
  console.log(`Rough score ${r.roughScore.teamScore}/100 — ${r.roughScore.note}`);
  console.log('Limits of the damage model: docs/agent-tools.md');
}
