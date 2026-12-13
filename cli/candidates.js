#!/usr/bin/env node
/**
 * cli/candidates.js
 * Rank every format-legal Pokémon for one slot of a team, each on its
 * most-used set, by the team score it gives against the usage file's top N.
 *
 *   node cli/candidates.js team.txt --slot 4                 # replace slot 4
 *   node cli/candidates.js five.txt                          # fill the empty sixth slot
 *   node cli/candidates.js team.txt --slot 6 --format regmd --limit 20 --json
 *
 * Needs network once a day for the legality rules (cached), like `legality`.
 * Exit code: 0 ok, 2 could not run.
 */

import fs from 'node:fs';
import { Command } from 'commander';
import { parseSets } from '../src/parser.js';
import { checkTeam, toId } from '../src/legality.js';
import { parseWeightedSets } from '../src/metaReport.js';
import { usageSet, rankCandidates } from '../src/candidates.js';
import { resolveSpeciesName, resolveSpeciesExact } from '../src/calcEngine.js';
import { loadRules } from './lib/psData.js';
import { usageFiles, pickUsageId, loadUsage, describeSample } from './lib/usageData.js';

const program = new Command();
program
  .name('candidates')
  .description('Rank legal Pokémon for one slot of a team by the team score they give')
  .argument('[file]', 'team paste file (reads stdin when omitted)')
  .option('--slot <n>', 'slot to replace (1–6); omit to fill the sixth slot of a five-Pokémon team')
  .option('--format <id>', 'usage file id or its ending, e.g. "regmc" or "regmd" (default: newest bundled Smogon format)')
  .option('--rules <format>', 'legality format (default: the one matching the usage file)')
  .option('--top <n>', 'how many of the most-used Pokémon to test against', '40')
  .option('--extra <file>', 'extra opponents with a "Weight: N%" line each, as in team-report')
  .option('--min-usage <pct>', 'only try Pokémon with at least this usage %', '0')
  .option('--limit <n>', 'how many candidates to list', '15')
  .option('--mega-rule <rule>', 'with 2+ Megas: "evolve" (one Mega Evolution per battle, as Showdown enforces; default) or "bring" (one Mega per bring)', 'evolve')
  .option('--rolls <rule>', '"likely" (median roll; default) or "strict", as in team-report', 'likely')
  .option('--json', 'print JSON instead of text')
  .option('--refresh', 'refetch Pokémon Showdown data instead of using the day-old cache')
  .parse(process.argv);

const opts = program.opts();
const [file] = program.args;

function die(msg) {
  if (opts.json) console.log(JSON.stringify({ error: msg }));
  else console.error(`Error: ${msg}`);
  process.exit(2);
}
const int = (v, name, min) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min) die(`--${name} must be a whole number of at least ${min} (got "${v}").`);
  return n;
};

const top = int(opts.top, 'top', 1);
const limit = int(opts.limit, 'limit', 1);
const minUsage = Number(opts.minUsage);
if (!(minUsage >= 0)) die(`--min-usage must be a percentage (got "${opts.minUsage}").`);

let team;
try { team = parseSets(file ? fs.readFileSync(file, 'utf8') : fs.readFileSync(0, 'utf8')); } catch (e) { die(e.message); }
if (team.length === 0) die('No Pokémon found in the paste.');
if (team.length > 6) die(`The team has ${team.length} Pokémon; at most 6.`);

let slot;
if (opts.slot !== undefined) {
  slot = int(opts.slot, 'slot', 1);
  if (slot > 6) die('--slot must be 1 to 6.');
  if (slot > team.length + 1) die(`--slot ${slot}: the team has only ${team.length} Pokémon.`);
} else if (team.length === 5) slot = 6;
else die(team.length === 6 ? 'The team is full: pick a member to replace with --slot.' : `The team has ${team.length} Pokémon: use --slot to say which slot to fill.`);

const currentSet = slot <= team.length ? team[slot - 1] : null;
const fixedSets = team.filter((_, i) => i !== slot - 1);

let extra = [];
if (opts.extra) {
  try { extra = parseWeightedSets(fs.readFileSync(opts.extra, 'utf8')); } catch (e) { die(`--extra: ${e.message}`); }
}

let report;
try {
  const files = usageFiles();
  const id = pickUsageId(opts.format, files);
  const usage = loadUsage(id, files);
  const data = usage.chaos.data;

  const rulesFormat = opts.rules ?? id.replace(/^limitless/, 'gen9champions');
  const { rules } = await loadRules({ format: rulesFormat, refresh: opts.refresh });

  // Items the fixed members hold (Item Clause) and their species (Species Clause, via the checker).
  const takenItems = new Set(fixedSets.map(s => toId(s.item)).filter(Boolean));
  const rejected = {};
  const reject = (name, reason) => { (rejected[reason] ??= []).push(name); };
  const candidates = [];
  for (const [name, entry] of Object.entries(data)) {
    if ((entry.usage ?? 0) * 100 < minUsage) continue;
    if (!resolveSpeciesExact(name)) { reject(name, 'the damage calc has no such species'); continue; }
    const built = usageSet(name, entry, { takenItems });
    if (!built.set) { reject(name, built.reason); continue; }
    // Check it as the last member, so any clause error lands on its slot.
    const check = checkTeam([...fixedSets, built.set], rules);
    const own = check.errors.filter(e => e.slot === fixedSets.length + 1);
    if (own.length) { reject(name, own[0].code); continue; }
    candidates.push({ name, set: built.set, usage: entry.usage ?? 0 });
  }

  report = {
    usageFormat: id,
    rulesFormat: rules.format,
    source: usage.source,
    slot,
    replacing: currentSet ? resolveSpeciesName(currentSet.name) : null,
    ...rankCandidates({ fixedSets, currentSet, candidates, chaosData: usage.chaos, top, extra, limit, rolls: opts.rolls, megaRule: opts.megaRule }),
    rejected: Object.fromEntries(Object.entries(rejected).map(([reason, names]) => [reason, { count: names.length, examples: names.slice(0, 8) }])),
  };
} catch (e) { die(e.message); }

if (opts.json) console.log(JSON.stringify(report, null, 2));
else printText(report);

function printText(r) {
  const pad = (s, n) => String(s).padEnd(n);
  const evLine = evs => Object.entries(evs).filter(([, v]) => v).map(([k, v]) => `${v} ${{ hp: 'HP', atk: 'Atk', def: 'Def', spa: 'SpA', spd: 'SpD', spe: 'Spe' }[k]}`).join(' / ');
  console.log(`Slot ${r.slot}${r.replacing ? ` (replacing ${r.replacing})` : ' (empty)'} — ${r.usageFormat} (${describeSample(r.source)}), legality: ${r.rulesFormat}`);
  console.log(`Tested against ${r.opponents} opponents. Unanswered ${r.replacing ? `with ${r.replacing}` : 'with five'}: ${r.baseline.unanswered.map(u => `${u.name} ${u.usagePct}%`).join(', ') || 'none'}.`);
  console.log(`${r.tried} legal candidates tried, each on its most-used set. Ranked by ${r.ranking}.\n`);
  console.log(`  ${pad('#', 4)}${pad('Pokémon', 20)}${pad('usage', 8)}${pad('unanswered fixed', 18)}other changes`);
  r.candidates.forEach((c, i) => {
    const fixedUn = c.fixes.filter(f => f.from === 'unanswered');
    const other = c.fixes.filter(f => f.from !== 'unanswered');
    const un = fixedUn.length ? `${c.unansweredRemovedPct}%: ${fixedUn.map(f => f.name).join(', ')}` : '—';
    console.log(`  ${pad(i + 1, 4)}${pad(c.name, 20)}${pad(`${c.usagePct}%`, 8)}${un}`);
    if (other.length) console.log(`      better: ${other.slice(0, 5).map(f => `${f.name} ${f.usagePct}% (${f.from}→${f.to})`).join(', ')}${other.length > 5 ? ` +${other.length - 5} more` : ''}`);
    if (c.breaks.length) console.log(`      worse:  ${c.breaks.slice(0, 5).map(b => `${b.name} ${b.usagePct}% (${b.from}→${b.to})`).join(', ')}`);
    console.log(`      still unanswered: ${c.stillUnanswered.join(', ') || 'none'}`);
    console.log(`      set: ${c.set.item ? `@ ${c.set.item}, ` : ''}${c.set.ability ?? ''}, ${c.set.nature} ${evLine(c.set.evs)}: ${c.set.moves.join(' / ')}`);
    if (c.playsMega) console.log(`      two Megas: scored with ${c.playsMega} as the one that evolves`);
    console.log(`      rough score ${c.teamScore} (${c.delta >= 0 ? '+' : ''}${c.delta})`);
  });
  const rej = Object.entries(r.rejected);
  if (rej.length) console.log(`\nNot tried: ${rej.map(([reason, v]) => `${v.count} ${reason}`).join(', ')}.`);
  if (r.source.kind === 'limitless') console.log('Candidate and opponent spreads are assumed: tournament team lists have no stat points.');
  console.log('Each candidate plays its most-used set, not one tuned for this team; a low-usage Pokémon\'s set rests on few games. Same damage limits as team-report (docs/agent-tools.md).');
  console.log(`Rough score: ${r.scoreNote}`);
}
