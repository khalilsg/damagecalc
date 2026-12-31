/**
 * src/usageTrim.js
 *
 * How a usage file is cut down before the site serves it, shared by
 * scripts/update-chaos.js (Smogon) and scripts/import-limitless.js
 * (tournament team lists), so both kinds of file in public/data/chaos/
 * have the same fields per species:
 *
 *   usage     — float (share of teams)
 *   count     — weighted number of sets, so a move's share of sets is
 *               Moves[move] / count
 *   Moves     — top 8 by usage (offensive checks, leadability signals,
 *               K Calc's opponent moves)
 *   Spreads   — top 5 by usage (nature + stat points for defensive calcs)
 *   Items     — top 5 by usage (damage modifiers)
 *   Abilities — the most-used one (opponents get their usual ability:
 *               Pelipper's Drizzle, not the calc's default Keen Eye)
 *
 * Teammates and the other CLI-only fields stay out: the site doesn't use
 * them, and they would make each download about 50% larger.
 */

export const TOP_MOVES = 8;
export const TOP_SPREADS = 5;
export const TOP_ITEMS = 5;
export const TOP_ABILITIES = 1;
export const TOP_TEAMMATES = 10;

export function topN(obj, n) {
  return Object.fromEntries(
    Object.entries(obj ?? {})
      .sort((a, b) => b[1] - a[1])
      .slice(0, n),
  );
}

/**
 * One species entry, trimmed for the site. `count` is the entry's own when it
 * has one (tournament files count teams); otherwise the sum of its Abilities
 * counts (Smogon's raw files have no such field).
 */
export function trimEntry(entry) {
  const count = entry.count ?? Object.values(entry.Abilities ?? {}).reduce((s, v) => s + v, 0);
  return {
    usage: entry.usage ?? 0,
    count: Math.round(count * 10) / 10,
    Moves: topN(entry.Moves, TOP_MOVES),
    Spreads: topN(entry.Spreads, TOP_SPREADS),
    Items: topN(entry.Items, TOP_ITEMS),
    Abilities: topN(entry.Abilities, TOP_ABILITIES),
  };
}
