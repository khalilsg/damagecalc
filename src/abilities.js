/**
 * src/abilities.js
 *
 * Which ability to give a Pokémon built from usage data. Shared by the site's
 * Lead Selector (src/leadSelector/) and the CLI's meta report.
 *
 *   megaAbility(name)          a Mega's ability, from Showdown's data (src/megaAbilities.js),
 *                              because @smogon/calc has placeholders for many Champions Megas
 *   usualAbility(name, entry)  the most-used ability in a usage entry's Abilities counts;
 *                              a Mega always gets megaAbility (tournament lists record the
 *                              ability it has before Mega Evolving); undefined = calc default
 */

import { Generations } from '@smogon/calc';
import { MEGA_ABILITIES } from './megaAbilities.js';

const gen = Generations.get(9);
const toId = s => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const isMegaName = name => /-(Mega|Primal)/.test(String(name));

export function megaAbility(name) {
  return MEGA_ABILITIES[name] ?? gen.species.get(toId(name))?.abilities?.[0];
}

export function usualAbility(name, entry) {
  if (isMegaName(name)) return megaAbility(name);
  const top = Object.entries(entry?.Abilities ?? {}).sort((a, b) => b[1] - a[1])[0]?.[0];
  return top ? gen.abilities.get(toId(top))?.name : undefined;
}
