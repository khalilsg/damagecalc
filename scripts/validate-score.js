#!/usr/bin/env node
/**
 * scripts/validate-score.js
 *
 * Do teams the meta report scores higher actually win more? Checked against
 * tournament teams with records (data/limitless/teams/, from
 * npm run import-limitless), with a held-out test set:
 *
 *   training events  (before --test-from): build the opponent field (top N),
 *                    and choose the roll rule on a sample of training teams
 *   test events      (--test-from up to --exclude-from): score each team once
 *                    against the training field, with the chosen rule, and
 *                    compare with its win rate
 *
 * Events on or after --exclude-from are left out (still running when the
 * data was pulled). Teams' own spreads are not in the lists; they get the
 * same borrowed or guessed spreads the import gives opponents.
 *
 *   npm run validate-score
 *   npm run validate-score -- --json > validation.json
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Command } from 'commander';
import { Generations } from '@smogon/calc';
import { buildMetaReport } from '../src/metaReport.js';
import { aggregateTeams, borrowSpread, borrowSpreads } from '../src/limitless.js';
import { megaFormeFor } from '../src/calcEngine.js';
import { SMOGON_FORMATS, parseSpread } from '../src/leadSelector/chaos.js';
import { spearman, partialSpearman, clusterBootstrap, rng } from '../src/stats.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const gen = Generations.get(9);
const toId = s => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const round3 = n => Math.round(n * 1000) / 1000;

const program = new Command();
program
  .name('validate-score')
  .description('Check meta-report scores against tournament win rates, on held-out events')
  .option('--teams <file>', 'teams file from import-limitless', path.join(ROOT, 'data', 'limitless', 'teams', 'limitlessvgc2026regmd.json'))
  .option('--test-from <date>', 'first date of the test events', '2026-12-09')
  .option('--exclude-from <date>', 'leave out events from this date on (unfinished)', '2026-12-13')
  .option('--top <n>', 'opponents in the field', '40')
  .option('--min-games <n>', 'skip teams with fewer games', '4')
  .option('--train-sample <n>', 'training teams used to choose the roll rule', '800')
  .option('--seed <n>', 'random seed', '11')
  .option('--json', 'print JSON')
  .parse(process.argv);
const opts = program.opts();
const log = (...a) => console.error(...a);

const file = JSON.parse(fs.readFileSync(opts.teams, 'utf8'));
const minGames = Number(opts.minGames);
const games = t => t.record.wins + t.record.losses + t.record.ties;
const winRate = t => (t.record.wins + 0.5 * t.record.ties) / games(t);
const usable = file.teams.filter(t => t.date < opts.excludeFrom && games(t) >= minGames);
const train = usable.filter(t => t.date < opts.testFrom);
const test = usable.filter(t => t.date >= opts.testFrom);
if (!train.length || !test.length) { log('Error: empty training or test set; check the dates.'); process.exit(2); }

// ── Spreads (the lists have none) ─────────────────────────────────────────────
const sources = SMOGON_FORMATS.map(f => f.prefix).filter(p => p.includes('vgc'))
  .filter(p => fs.existsSync(path.join(ROOT, 'public', 'data', 'chaos', `${p}.json`)))
  .map(id => ({ id, data: JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'chaos', `${id}.json`), 'utf8')).data }));
const offenseOf = key => { const s = gen.species.get(toId(key)); return s && s.baseStats.spa > s.baseStats.atk ? 'spa' : 'atk'; };
const keyOf = m => megaFormeFor(m.name, m.item) ?? m.name;
const spreadFor = (key, nature) => borrowSpread(key, nature, sources, offenseOf(key));
const toSet = m => {
  const { spread } = spreadFor(keyOf(m), m.nature);
  const { nature, evs } = parseSpread(spread);
  return { name: m.name, item: m.item ?? undefined, ability: m.ability ?? undefined, nature, moves: m.moves,
    level: 50, evs: { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0, ...evs }, ivs: { hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31 } };
};

// ── The field: training teams only ────────────────────────────────────────────
const field = aggregateTeams(
  train.map(t => ({ weight: 1, sets: t.team.map(m => ({ ...m, name: m.name })) })),
  // The field's spread mix, as import-limitless builds it; each team's own Pokémon get one spread (above).
  { key: keyOf, spread: (key, nature) => borrowSpreads(key, nature, sources, offenseOf(key)) },
);
const chaos = { info: { metagame: `${file.info.metagame} (training events)` }, data: field.data };
const top = Number(opts.top);

// ── Predictors ────────────────────────────────────────────────────────────────
function measure(t, rolls) {
  const r = buildMetaReport(t.team.map(toSet), chaos, { top, rolls });
  const s = r.summary;
  return {
    score: r.roughScore.teamScore,
    unansweredPct: s.unanswered.reduce((a, u) => a + u.usagePct, 0),
    bigThreats: s.bigThreats.length,
    // Baseline: how popular the team's Pokémon are in the field.
    popularity: t.team.reduce((a, m) => a + (field.data[keyOf(m)]?.usage ?? 0), 0) / t.team.length,
    winRate: winRate(t), event: t.event,
  };
}

function correlations(rows) {
  const y = rows.map(r => r.winRate);
  const col = k => rows.map(r => r[k]);
  const ci = k => clusterBootstrap(rows, rs => spearman(rs.map(r => r[k]), rs.map(r => r.winRate)), r => r.event, { reps: 500, seed: Number(opts.seed) });
  const quart = k => {
    const sorted = [...rows].sort((a, b) => a[k] - b[k]);
    const q = Math.floor(sorted.length / 4);
    const mean = rs => rs.reduce((a, r) => a + r.winRate, 0) / rs.length;
    return { bottom: round3(mean(sorted.slice(0, q))), top: round3(mean(sorted.slice(-q))) };
  };
  const out = {};
  for (const k of ['score', 'unansweredPct', 'bigThreats', 'popularity']) {
    const c = ci(k);
    out[k] = { spearman: round3(spearman(col(k), y)), ci95: [round3(c.low), round3(c.high)], winRateByQuartile: quart(k) };
  }
  out.scoreGivenPopularity = round3(partialSpearman(col('score'), y, col('popularity')));
  return out;
}

// ── Training: choose the roll rule ───────────────────────────────────────────
const rand = rng(Number(opts.seed));
const sample = [...train].sort(() => rand() - 0.5).slice(0, Number(opts.trainSample));
const trainResults = {};
for (const rolls of ['likely', 'strict']) {
  log(`Training: scoring ${sample.length} teams with --rolls ${rolls}…`);
  const rows = sample.map(t => measure(t, rolls));
  trainResults[rolls] = { spearman: round3(spearman(rows.map(r => r.score), rows.map(r => r.winRate))) };
}
const chosen = Object.entries(trainResults).sort((a, b) => b[1].spearman - a[1].spearman)[0][0];
log(`Chosen on training data: --rolls ${chosen}`);

// ── Test: score once, compare with results ───────────────────────────────────
log(`Test: scoring ${test.length} teams…`);
const testRows = test.map(t => measure(t, chosen));
const result = {
  data: {
    teamsFile: path.relative(ROOT, opts.teams),
    trainEvents: new Set(train.map(t => t.event)).size, trainTeams: train.length,
    testEvents: new Set(test.map(t => t.event)).size, testTeams: test.length,
    trainDates: [train.map(t => t.date).sort()[0], train.map(t => t.date).sort().at(-1)],
    testDates: [test.map(t => t.date).sort()[0], test.map(t => t.date).sort().at(-1)],
    minGames, top, fieldSpecies: Object.keys(field.data).length,
    meanGames: round3(test.reduce((a, t) => a + games(t), 0) / test.length),
  },
  training: { sample: sample.length, byRule: trainResults, chosen },
  test: correlations(testRows),
};

if (opts.json) { console.log(JSON.stringify(result, null, 2)); process.exit(0); }

const T = result.test;
const line = (label, x) => `  ${label.padEnd(34)} ${String(x.spearman).padStart(6)}   95% CI [${x.ci95[0]}, ${x.ci95[1]}]   win rate, bottom vs top quartile: ${x.winRateByQuartile.bottom} vs ${x.winRateByQuartile.top}`;
console.log(`Training: ${result.data.trainTeams} teams, ${result.data.trainEvents} events (${result.data.trainDates.join(' to ')}); rule chosen on ${sample.length} of them: --rolls ${chosen} (${Object.entries(trainResults).map(([k, v]) => `${k} ${v.spearman}`).join(', ')})`);
console.log(`Test: ${result.data.testTeams} teams, ${result.data.testEvents} events (${result.data.testDates.join(' to ')}), ${result.data.meanGames} games per team on average\n`);
console.log('Spearman correlation with win rate on the test events (positive = higher goes with winning more):');
console.log(line('rough score', T.score));
console.log(line('unanswered usage (lower is better)', T.unansweredPct));
console.log(line('big threats (lower is better)', T.bigThreats));
console.log(line('popularity of its Pokémon (baseline)', T.popularity));
console.log(`  score with popularity removed      ${T.scoreGivenPopularity}`);
console.log('\nIntervals resample whole events. Win rates over a handful of games are noisy, and player skill is not in the data.');
