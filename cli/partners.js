#!/usr/bin/env node
/**
 * cli/partners.js
 * List the most common teammates of one to five Pokémon in a usage file.
 *
 *   node cli/partners.js Sneasler
 *   node cli/partners.js Sneasler Rillaboom --format regmd --top 15
 *   node cli/partners.js "Charizard-Mega-Y" --json
 *
 * Exit code: 0 ok, 2 could not run.
 */

import { Command } from 'commander';
import { Generations } from '@smogon/calc';
import { findPartners } from '../src/partners.js';
import { usageFiles, pickUsageId, loadUsage, describeSample, newerTournamentData } from './lib/usageData.js';

const program = new Command();
program
  .name('partners')
  .description('List the most common teammates of one to five Pokémon')
  .argument('<pokemon...>', 'one to five Pokémon, as usage files name them (e.g. "Charizard-Mega-Y")')
  .option('--format <id>', 'usage file id or its ending, e.g. "regmc" or "regmd" (default: newest bundled Smogon format)')
  .option('--top <n>', 'how many partners to list', '10')
  .option('--json', 'print JSON instead of text')
  .parse(process.argv);

const opts = program.opts();
const names = program.args;

function die(msg) {
  if (opts.json) console.log(JSON.stringify({ error: msg }));
  else console.error(`Error: ${msg}`);
  process.exit(2);
}

const gen = Generations.get(9);
const baseOf = name => gen.species.get(String(name).toLowerCase().replace(/[^a-z0-9]/g, ''))?.baseSpecies ?? name;

let report;
try {
  const top = Number(opts.top);
  if (!Number.isInteger(top) || top < 1) throw new Error(`--top must be a whole number of at least 1 (got "${opts.top}").`);
  const files = usageFiles();
  const id = pickUsageId(opts.format, files);
  const usage = loadUsage(id, files);
  if (!usage.hasTeammates)
    throw new Error(`${id} has no teammate data. Rerun "npm run update-chaos" for its month (Smogon) or "npm run import-limitless".`);
  report = {
    format: id,
    source: usage.source,
    ...findPartners(usage.chaos.data, names, { top, baseOf }),
  };
  const newer = !opts.format ? newerTournamentData(files) : null;
  if (newer) report.notes = [`No --format given, so this uses Smogon's ${id}. Tournament team lists for a newer regulation are in ${newer}: add --format ${newer}.`];
  if (report.core.length === 0) throw new Error(`None of ${names.join(', ')} is in ${id}. Names follow the usage file, e.g. "Charizard-Mega-Y", "Indeedee-F".`);
} catch (e) { die(e.message); }

if (opts.json) console.log(JSON.stringify(report, null, 2));
else printText(report);

function printText(r) {
  const pad = (s, n) => String(s).padEnd(n);
  console.log(`Partners of ${r.core.map(c => `${c.name} (${c.usagePct}%)`).join(' + ')} — ${r.format} (${describeSample(r.source)})`);
  if (r.missing.length) console.log(`Not in this usage file: ${r.missing.join(', ')}`);
  if (r.noTeammates.length) console.log(`No teammate data for: ${r.noTeammates.join(', ')}`);
  const used = r.core.filter(c => !r.noTeammates.includes(c.name));
  if (r.method === 'pairwise-average')
    console.log('Ranked by the average share of each one\'s sets that had the partner. The data is pairwise, so this is not the share of teams with all of them.');

  const colW = Math.max(12, ...used.map(c => c.name.length + 7));
  console.log(`\n  ${pad('Partner', 22)}${used.length > 1 ? pad('avg', 8) : ''}${used.map(c => pad(`with ${c.name}`, colW)).join('')}usage`);
  for (const p of r.partners) {
    const cells = used.map(c => pad(p.withEach[c.name] == null ? '— (not top 10)' : `${p.withEach[c.name]}%`, colW)).join('');
    console.log(`  ${pad(p.name, 22)}${used.length > 1 ? pad(`${p.avgPct}%`, 8) : ''}${cells}${p.usagePct}%`);
  }
  if (r.source.kind === 'limitless') console.log(`\nFrom ${r.source.teams} tournament team lists (${r.source.from} to ${r.source.to}).`);
  for (const n of r.notes ?? []) console.log(`\nNote: ${n}`);
}
