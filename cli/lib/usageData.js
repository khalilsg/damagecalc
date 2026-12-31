/**
 * cli/lib/usageData.js
 *
 * Find and load usage data for the CLI tools, from three places:
 *   public/data/chaos/<prefix>.json   usage trimmed for the site (Smogon, and tournament
 *                                     files written with import-limitless --site)
 *   data/chaos-extra/<prefix>.json    Smogon teammates and abilities for those files (CLI only)
 *   data/limitless/<id>.json          usage built from tournament team lists
 *                                     (scripts/import-limitless.js), teammates included;
 *                                     wins over the trimmed public copy of the same id
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { KNOWN_FORMATS } from '../../src/leadSelector/chaos.js';
import { matchFormatId } from '../../src/formatMatch.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DATA_DIRS = [path.join(ROOT, 'public', 'data', 'chaos'), path.join(ROOT, 'data', 'limitless')];
const EXTRA_DIR = path.join(ROOT, 'data', 'chaos-extra');

/** id → file path for every usage file on disk. */
export function usageFiles() {
  const files = new Map();
  for (const dir of DATA_DIRS) {
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir)) if (f.endsWith('.json')) files.set(f.slice(0, -5), path.join(dir, f));
  }
  return files;
}

/**
 * Resolve --format to a usage file id. With no query: the first format in
 * KNOWN_FORMATS that is on disk (the site's default too). Throws with the choices when nothing or
 * several match.
 */
export function pickUsageId(query, files = usageFiles()) {
  const available = [...files.keys()];
  if (!query) {
    const known = KNOWN_FORMATS.map(f => f.prefix).find(p => available.includes(p));
    return known ?? available[0];
  }
  const { id, candidates } = matchFormatId(available, query);
  if (id) return id;
  if (candidates.length) throw new Error(`"${query}" matches several usage files: ${candidates.join(', ')}. Use one of those ids.`);
  throw new Error(`No usage data for "${query}". Available: ${available.join(', ')}. Run "npm run update-chaos" (Smogon) or "npm run import-limitless" (tournament team lists) to add more.`);
}

/**
 * A tournament file other than `chosen`, if one exists (for a hint when
 * --format is omitted and the default is a Smogon file).
 */
export function newerTournamentData(files = usageFiles(), chosen = null) {
  if (chosen?.startsWith('limitless')) return null;
  return [...files.keys()].find(k => k.startsWith('limitless')) ?? null;
}

/**
 * Load a usage file. Teammates and Abilities are merged in from
 * data/chaos-extra/ for Smogon files that have one there; Limitless files
 * carry their own.
 * @returns {{ id, chaos: { info, data }, source: object, hasTeammates: boolean }}
 */
export function loadUsage(id, files = usageFiles()) {
  const chaos = JSON.parse(fs.readFileSync(files.get(id), 'utf8'));
  const info = chaos.info ?? {};
  const extraFile = path.join(EXTRA_DIR, `${id}.json`);
  if (info.source !== 'limitless' && fs.existsSync(extraFile)) {
    const extra = JSON.parse(fs.readFileSync(extraFile, 'utf8')).data ?? {};
    for (const [name, entry] of Object.entries(chaos.data)) if (extra[name]) Object.assign(entry, extra[name]);
  }
  const source = info.source === 'limitless'
    ? { kind: 'limitless', teams: info.teams, events: info.events?.length ?? 0, from: info.from, to: info.to,
        spreadSources: info.spreadSources, note: info.note }
    : { kind: 'smogon', battles: info['number of battles'] ?? null };
  const hasTeammates = Object.values(chaos.data).some(e => e.Teammates && Object.keys(e.Teammates).length);
  return { id, chaos, source, hasTeammates };
}

/** "1,063,949 battles" or "4987 tournament teams, 2026-12-02 to 2026-12-13" */
export function describeSample(source) {
  return source.kind === 'limitless'
    ? `${source.teams} tournament teams, ${source.from} to ${source.to}`
    : `${source.battles?.toLocaleString() ?? '?'} battles`;
}
