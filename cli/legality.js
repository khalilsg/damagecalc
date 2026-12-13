#!/usr/bin/env node
/**
 * cli/legality.js
 * Check a Showdown-format team paste against a Champions format's rules.
 *
 *   node cli/legality.js teams/sunsand.txt
 *   node cli/legality.js --format regmcbo3 --json < team.txt
 *
 * Exit code: 0 legal, 1 illegal, 2 could not run.
 */

import fs from 'node:fs';
import { Command } from 'commander';
import { parseSets } from '../src/parser.js';
import { resolveSpeciesName } from '../src/calcEngine.js';
import { checkTeam } from '../src/legality.js';
import { loadRules } from './lib/psData.js';

const program = new Command();
program
  .name('legality')
  .description('Check a team paste against Champions format rules')
  .argument('[file]', 'team paste file (reads stdin when omitted)')
  .option('--format <format>', 'format prefix or label, e.g. "regmcbo3" (default: current VGC regulation)')
  .option('--json', 'print JSON instead of text')
  .option('--refresh', 'refetch Pokémon Showdown data instead of using the day-old cache')
  .option('--list-formats', 'list the Champions formats this can check (Flat Rules: VGC and BSS) and exit')
  .parse(process.argv);

const opts = program.opts();
const [file] = program.args;

function resolveAlias(name) {
  try { return resolveSpeciesName(name); } catch { return null; }
}

try {
  const { rules, format, formats, notes } = await loadRules({
    format: opts.format, refresh: opts.refresh, resolveAlias,
  });

  if (opts.listFormats) {
    for (const f of formats) console.log(`${f.prefix}\t${f.name}`);
    process.exit(0);
  }

  const text = file ? fs.readFileSync(file, 'utf8') : fs.readFileSync(0, 'utf8');
  const report = { ...checkTeam(parseSets(text), rules), formatPrefix: format.prefix, notes };

  if (opts.json) console.log(JSON.stringify(report, null, 2));
  else printText(report);
  process.exit(report.legal ? 0 : 1);
} catch (e) {
  if (opts.json) console.log(JSON.stringify({ error: e.message }));
  else console.error(`Error: ${e.message}`);
  process.exit(2);
}

function printText(r) {
  const line = i => `  ${i.slot ? `#${i.slot} ${i.species}: ` : ''}${i.message}`;
  const verdict = r.legal ? 'LEGAL'
    : r.setsLegal ? 'NOT LEGAL (every set is legal; the team needs 6 Pokémon)'
    : 'NOT LEGAL';
  console.log(`${r.format}: ${verdict}`);
  if (r.errors.length)   { console.log(`\nErrors (${r.errors.length})`);     r.errors.forEach(i => console.log(line(i))); }
  if (r.warnings.length) { console.log(`\nWarnings (${r.warnings.length})`); r.warnings.forEach(i => console.log(line(i))); }
  if (r.megas.length > 1) console.log(`\nMegas on team: ${r.megas.join(', ')} (all may be brought; only one can Mega Evolve per battle)`);
  for (const n of r.notes) console.log(`\nNote: ${n}`);
}
