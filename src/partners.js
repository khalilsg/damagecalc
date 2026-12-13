/**
 * src/partners.js
 *
 * "Who usually plays alongside these Pokémon?" from usage data. Pure: the CLI
 * (cli/partners.js) loads the data.
 *
 * Usage files keep each species' top 10 teammates as pairwise counts: how many
 * of its sets were on a team with that teammate. So for one Pokémon the answer
 * is exact (within its top 10). For several, the data can't say how many teams
 * had all of them at once; candidates are ranked by their average pairwise
 * rate across the core instead, and the output says so.
 *
 * Public API:
 *   findPartners(data, names, { top, baseOf }) → PartnersReport
 */

const toId = s => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const round1 = n => Math.round(n * 10) / 10;

/** The usage-file key for a name the user typed (case and punctuation ignored). */
export function findKey(data, name) {
  if (data[name]) return name;
  const id = toId(name);
  return Object.keys(data).find(k => toId(k) === id) ?? null;
}

/**
 * @param {object}   data     usage file `data` ({ species: { usage, count, Teammates } })
 * @param {string[]} names    one to five Pokémon
 * @param {object}   [opts]
 * @param {number}   [opts.top=10]   partners to list
 * @param {(name: string) => string} [opts.baseOf]  base species, for Species Clause
 * @returns {{
 *   core: { name, usagePct, count }[],
 *   missing: string[],                       names with no usage entry
 *   noTeammates: string[],                   core members without teammate data
 *   method: 'single' | 'pairwise-average',
 *   partners: { name, usagePct, avgPct, withEach: { [core]: number|null }, inEveryTop10: boolean }[],
 * }}
 *   withEach[core] is the % of that core member's sets that had this partner,
 *   or null when the partner is outside its top 10 (somewhere below the 10th).
 */
export function findPartners(data, names, { top = 10, baseOf = n => n } = {}) {
  if (!Array.isArray(names) || names.length < 1 || names.length > 5)
    throw new Error('Give one to five Pokémon.');

  const missing = [];
  const core = [];
  for (const name of names) {
    const key = findKey(data, name);
    if (!key) missing.push(name);
    else if (!core.some(c => c.name === key)) core.push({ name: key, usagePct: round1((data[key].usage ?? 0) * 100), count: data[key].count ?? null });
  }
  const seenBase = new Map();
  for (const c of core) {
    const base = toId(baseOf(c.name));
    if (seenBase.has(base)) throw new Error(`${seenBase.get(base)} and ${c.name} are the same species; Species Clause allows one per team.`);
    seenBase.set(base, c.name);
  }
  const noTeammates = core.filter(c => !data[c.name].Teammates || !Object.keys(data[c.name].Teammates).length).map(c => c.name);
  const usable = core.filter(c => !noTeammates.includes(c.name));
  if (usable.length === 0) return { core, missing, noTeammates, method: core.length > 1 ? 'pairwise-average' : 'single', partners: [] };

  const coreBases = new Set(core.map(c => toId(baseOf(c.name))));
  const candidates = new Set(usable.flatMap(c => Object.keys(data[c.name].Teammates)));

  const partners = [...candidates]
    .filter(name => !coreBases.has(toId(baseOf(name))))     // Species Clause: no second forme of a core member
    .map(name => {
      const withEach = {};
      let sum = 0;
      for (const c of usable) {
        const mates = data[c.name].Teammates;
        const count = data[c.name].count;
        if (mates[name] == null || !count) { withEach[c.name] = null; continue; }
        const pct = 100 * mates[name] / count;
        withEach[c.name] = round1(pct);
        sum += pct;
      }
      return {
        name,
        usagePct: round1((data[name]?.usage ?? 0) * 100),
        avgPct: round1(sum / usable.length),
        withEach,
        inEveryTop10: Object.values(withEach).every(v => v != null),
      };
    })
    .sort((a, b) => (b.inEveryTop10 - a.inEveryTop10) || (b.avgPct - a.avgPct))
    .slice(0, top);

  return { core, missing, noTeammates, method: usable.length > 1 ? 'pairwise-average' : 'single', partners };
}
