/**
 * src/formatMatch.js
 *
 * Match a loose format label ("regmc", "Reg M-C Bo3", a full chaos prefix)
 * against a list of format ids such as "gen9championsvgc2026regmc". Shared by
 * the legality and team-report CLIs so both read --format the same way.
 *
 * Order: exact id → id ending with the query. Among suffix matches, VGC
 * formats win over BSS (singles), since these tools are for doubles. Plain
 * substrings are not matched: "ou" would otherwise find "doublesdraft".
 * If more than one id is still left, the match is ambiguous and nothing is
 * picked: the caller lists the candidates instead of guessing.
 */

export const toId = s => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * @param {string[]} ids    format ids in preference order
 * @param {string}   query  what the user typed
 * @returns {{ id: string|null, candidates: string[] }}
 *   id is null when nothing matches (candidates empty) or the match is ambiguous
 */
export function matchFormatId(ids, query) {
  const q = toId(query);
  if (!q) return { id: null, candidates: [] };
  if (ids.includes(q)) return { id: q, candidates: [q] };
  let hits = ids.filter(id => id.endsWith(q));
  if (hits.length > 1) {
    const vgc = hits.filter(id => id.includes('vgc'));
    if (vgc.length) hits = vgc;
  }
  return { id: hits.length === 1 ? hits[0] : null, candidates: hits };
}
