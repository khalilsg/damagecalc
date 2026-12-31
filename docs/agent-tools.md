# Agent Tools — command-line entry points for team planning

Two commands that let an AI agent (or you, in a terminal) check its own work
when drafting or adjusting a Champions team. Both read a Showdown-format paste
from a file or stdin, print text by default, and print JSON with `--json`.

The intended loop: the agent drafts a team → `legality` rejects anything that
can't exist → `team-report` shows what the team does and doesn't handle → the
agent revises and runs both again.

| Command | Question it answers | Needs network |
|---|---|---|
| `npm run legality -- team.txt` | Can this team be entered in the format? | Yes (GitHub, cached for a day) |
| `npm run team-report -- team.txt` | How does it fare against the most-used Pokémon? | No |
| `npm run partners -- Sneasler Rillaboom` | Who usually plays alongside these Pokémon? | No |
| `npm run candidates -- team.txt --slot 4` | Which Pokémon would do most for this slot? | Yes, for legality (cached for a day) |
| `npm run pokebench -- --mon X --usage regmd --optimize --json` | How many points flip a KO or a survival? | No with `--usage` |
| `npm run validate-score` | Do higher-scored teams win more? | No (needs `import-limitless` first) |
| `npm run import-limitless` | Build usage data for a new regulation from tournament team lists | Yes (Limitless API) |

---

## legality

```bash
node cli/legality.js team.txt                    # current VGC regulation
node cli/legality.js team.txt --format regmcbo3  # a specific format
node cli/legality.js --list-formats
node cli/legality.js --json < team.txt
```

Exit code `0` legal, `1` not legal, `2` couldn't run.

Only formats built on Showdown's **Flat Rules** can be checked: the VGC and BSS
regulations (and 4v4 Doubles Draft, which uses the same rules). Formats such
as OU or Hackmons ban by tier and are refused by name. `--format` takes a full
id or its ending (`regmc`, `Reg M-C Bo3`); when an ending fits both a VGC and a
BSS format, VGC wins; when it still fits several, the command lists them
instead of guessing.

**What it checks** — each rule mirrors Showdown's validator

- Species is in the Champions roster, not a Mythical or Restricted Legendary, and not on the format's banlist
- Every move exists and is in the species' Champions learnset (including its base forme's and pre-evolutions')
- Item exists, is available in Champions, and isn't on the format's banlist
- A Mega forme holds its Mega Stone. A base species holding its own stone (`Charizard @ Charizardite Y`, the way Showdown exports it) counts as that Mega, including the Mega forme's banlist entry
- Ability belongs to the species (a Mega may list its pre-Mega ability or its own)
- Stat points: 0–32 per stat, 66 in total; mainline-scale EVs (252) get one clear error
- All IVs are 31 (Champions has no IVs, so `IVs: 0 Spe` is illegal; use a −Spe nature)
- No stat points at all with a Serious nature is rejected, as Showdown does (it reads as an untrained export)
- Species Clause, Item Clause, exactly 6 Pokémon, at most 4 moves, no duplicate moves
- Warnings (don't fail the check): fewer than 4 moves, unspent stat points, a name that was auto-corrected, a Tera Type line

Pastes can use Showdown's export form: `Nickname (Species) (M) @ Item`.

**Where the rules come from.** `cli/lib/psData.js` reads Pokémon Showdown's own
data from GitHub: `config/formats.ts` (format list and banlists),
`data/mods/champions/` (roster, learnsets, item changes), and the base
`pokedex.ts`, `items.ts`, `moves.ts`. With no `--format`, it uses the first
Champions VGC format in `formats.ts`, which is the current regulation. Files
are cached in the OS temp folder for 24 hours; `--refresh` refetches.

**JSON shape**

```
{ format, formatPrefix, legal, setsLegal, complete, megas: string[], notes: string[],
  errors:   [{ slot, species, code, message }],
  warnings: [{ slot, species, code, message }] }
```

`legal` is what Showdown would say about the team as it stands, so a draft with
fewer than six Pokémon is not legal (`team-incomplete`). `setsLegal` is true
when every set is legal and the only problems are team-level ones like that,
which is the field to read while a team is still being drafted.

`code` is stable (`illegal-move`, `ev-total`, `item-clause`, …) — see
`src/legality.js` for the full set.

---

## team-report

```bash
node cli/team-report.js team.txt                         # newest bundled format, top 40
node cli/team-report.js team.txt --format regmabo3 --top 60
node cli/team-report.js team.txt --all                   # list every opponent, not only problems
node cli/team-report.js team.txt --extra guesses.txt     # add opponents at an assumed usage
node cli/team-report.js team.txt --top 0 --extra guesses.txt   # only those
node cli/team-report.js --json < team.txt
```

Runs the team against the top-N Pokémon by usage in a bundled chaos file
(`public/data/chaos/`). Only formats with a bundled file are available — run
`npm run update-chaos -- --month YYYY-MM` to add a month or a new regulation.
With no `--format`, it uses the first entry in `KNOWN_FORMATS`
(`src/leadSelector/chaos.js`) that is on disk, the site's default too:
currently the Reg M-D tournament file. `--format` matches the
same way as in `legality`.

**Extra opponents (`--extra`).** For a regulation whose usage stats haven't
caught up — Reg M-D unbanned Pokémon and items that no bundled file has — give
a file of Showdown-paste sets, each with a `Weight:` line: the share of teams
assumed to use it, on the same scale as the usage numbers (a chaos file's
`usage` is the share of teams carrying that Pokémon). `#` lines are comments.

```
Heatran @ Shuca Berry
Weight: 15%
Ability: Flash Fire
EVs: 32 HP / 32 SpA / 2 SpD
Modest Nature
- Heat Wave
- Earth Power
- Protect
```

Extras are tested alongside the top N, carry exactly the moves listed, and are
marked `"source": "extra"` in the JSON. Their weights count toward the team
score like any other usage, so an inflated guess moves the score; say so when
quoting one.

**Who the opponents are.** Each of the top N is judged on its most-used spread and item,
with its most-used ability (a Mega always has its Mega ability; with no
ability data, the calc's default, which for Pelipper is Keen Eye, not Drizzle). It carries only the moves seen on at least
25% of its sets (`MOVE_SHARE_MIN`), listed with their shares under `moves`.
A hit that needs a move on fewer than half of the opponent's sets is flagged
(`takesMoveUncommon`, and "needs Earthquake, on 30% of its sets" in the text),
since most opponents you meet won't have it.
Files written before `update-chaos` started storing each species' set count
only allow an estimate of that count, which makes shares read a little high.
An opponent the damage calc can't build is listed under `skipped`, not dropped.

**Spreads.** Answers are judged on each opponent's most-used spread
(`spreadSource` says where it came from and how common it is). The range
around it is built the way the damage calc page builds it, from the same
archetypes (`src/calcEngine.js`): the same opponent, item and ability, with
the spread swapped. Your hit runs from its max-Def or max-SpD spread (Bold or
Calm, 32 HP and 32 in the defense the move hits; Psyshock hits Def) to no bulk
at all (Serious, no points). Its hit on you runs from no offense to max Atk or
max SpA (Adamant or Modest 32; Body Press uses the max-Def spread). Its speed
runs from no Speed points to max Speed with a +Spe nature (`speedRange`).
`bounds` on each answer gives these ranges and the KO chance at each end.
When a hit is an OHKO (at least half the rolls) at one end and not the other,
the matchup is listed under `summary.spreadSensitive` ("OHKOs that depend on
the opponent's spread" in the text): read those as uncertain rather than
settled. Most-used opponents come first.

**Rolls and KO labels.** Every hit is reported as min, median and max % of
the target's HP, plus the share of its 16 damage rolls that KO (multi-hit
moves combine their hits). A KO is **guaranteed** (every roll), **likely**
(at least half), or **possible** (at least one). `ohkos` and `ohkoedBy` list
each KO with its label and chance.

**How an opponent is judged.** For each of your Pokémon against each
opponent, using the **likely** outcome on both sides by default
(`--rolls likely`): your OHKO counts when at least half your rolls KO, you
survive when fewer than half of theirs KO you, and "deals ≥50%" reads the
median roll. Why: the earlier rule read your lowest roll against their
highest, which is biased against your team (a 1-in-16 kill on you counted,
a 15-in-16 kill by you didn't), so close matchups always went to the
opponent. `--rolls strict` keeps that worst case for when you want answers
that hold on every roll.

| Answer | Rule |
|---|---|
| **strong** | OHKOs it and either moves first or survives its best hit — or deals ≥50% while taking under 50% |
| **ok** | deals ≥50% and survives its best hit |
| none | anything else |

**Two or more Megas.** Only one Pokémon can Mega Evolve in a battle, so
answers aren't counted across all six as Megas at once. The report scores one
scenario per Mega, with that Mega as the one that evolves, and leads with the
best (`playsMega`); `megaScenarios` gives each scenario's score and
unanswered opponents, and `threats[].betterWith` names opponents a different
choice handles better. With `--mega-rule evolve` (default) the other Megas
play as their base forme, holding their stone, with a base ability; that is
the rule Pokémon Showdown enforces. With `--mega-rule bring` they sit out, for
the stricter reading that only one Mega may be brought (as
docs/lead-selector.md assumes). `candidates` applies the same rule.

| Opponent status | Rule | Score |
|---|---|---|
| **covered** | two or more answers, at least one strong | 1 |
| **thin** | at least one answer | 0.5 |
| **unanswered** | no answers | 0 |

**What to read first.** Text and JSON lead with facts: the unanswered and
thin opponents, the opponents that likely or surely OHKO two or more of your
team, what each of your Pokémon OHKOs and is OHKOed by, and speed (how much
usage each outspeeds, and who outspeeds your whole team). Quote those.

**Rough score** (`roughScore.teamScore`, 0–100) is the usage-weighted average
of the status points across the opponents. Checked against held-out
tournament results (see validate-score), it tracks win rate only weakly
(Spearman 0.12), so treat it as a tiebreaker between versions of a team; the
output says so next to it.

**JSON shape**

```
{ format, rolls, battles, top, extra,                     // top: usage opponents; extra: --extra opponents
  skipped: [{ name, usagePct, reason, source }],  // opponents the calc can't build
  summary: {
    unanswered: [{ name, usagePct }],
    thin: [{ name, usagePct, answeredBy: string[] }],
    bigThreats: [{ name, usagePct, ohkos: [...] }],          // OHKO 2+ of yours, guaranteed or likely
    ohkoTable: [{ name, ohkos: string[], ohkoedBy: string[] }],  // guaranteed or likely
    spreadSensitive: [{ attacker, defender, opponentUsagePct, ko, koChance,      // ko, koChance: on its most-used spread
                        minPct, maxPct, koChanceMin, koChanceMax, moveMin, moveMax }],  // most-used opponents first
    speed: { yours: [{ name, speed, fasterThanUsagePct }], fasterThanAll: [{ name, speed, usagePct }] } },
  usageShare: { covered, thin, unanswered },      // % of top-N usage
  megas: string[], megaRule, playsMega,              // playsMega: null with fewer than 2 Megas
  megaScenarios: [{ mega, teamScore, unanswered: string[] }] | null,
  team: [{ name, speed, answers, strongAnswers, answersUsagePct,
           outspeedsUsagePct, ohkoedBy: [{ name, ko, chance }] }],
  problems: [{ name, usagePct, status, ohkos: [{ name, ko, chance }] }],
  notableMoves: { "Tailwind": string[], "Trick Room": string[], "Fake Out": string[], … },
  threats: [{ name, source, usagePct, item, ability, spread, speed, status, ohkos,   // source: "usage" | "extra"
              spreadSource: { source, sourceLabel, sharePct } | null,   // of `spread`, the one it is judged on
              speedRange: { min, max } | null,       // no Speed points to max Speed, +Spe nature
              moves: [{ move, pct }],             // the moves it is assumed to carry
              answers: [{ mon, move, minPct, medPct, maxPct, ko, koChance,
                          takesMove, takesMovePct, takesMinPct, takesMedPct, takesMaxPct,
                          takesKo, takesKoChance, outspeeds, quality,
                          bounds: null | {                         // null for extras: their sets are exact
                            out: { minPct, maxPct, koChanceMin, koChanceMax, moveMin, moveMax },  // max bulk → no bulk
                            taken: { … },                                                         // no offense → max offense
                            outspeedsAll, outspeedsNone,
                            spreadSensitive: { out, taken } } }] }],      // OHKO (≥ half the rolls) at one end only
  roughScore: { teamScore, note } }
// ko / takesKo: "guaranteed" | "likely" | "possible" | null; koChance: % of rolls that KO
// ohkos / ohkoedBy: [{ name, ko, chance, move, movePct, uncommonMove }], most certain first
// takesMoveUncommon / uncommonMove: the hit needs a move on under 50% of the opponent's sets
```

A base species holding its own Mega Stone is calculated as the Mega, as in
`legality`.

**Limits — what the numbers don't see**

- Each opponent is judged on its most-used spread and item, with its most-used ability, carrying only its common moves (see above); `bounds` gives the range from the calc page's archetypes, which keep its item and ability
- The spread it is judged on is assumed: tournament lists have none, so it is borrowed from an earlier regulation's ladder or guessed (`spreadSource` says which)
- Best single move at full HP: no Protect, redirection, Intimidate, Helping Hand, screens, or stat stages
- IVs are taken from the paste as written; run `legality` first, since anything but 31 is illegal
- Weather counts only when the attacker's own ability sets it; terrain is not applied
- Speed is raw (Choice Scarf included); Tailwind and Trick Room are listed under `speedControl`, not simulated
- Focus Sash is honored; other survival effects are whatever `@smogon/calc` applies
- Mega abilities come from Showdown's data (`src/megaAbilities.js`, rebuilt by `npm run update-mega-abilities`), because `@smogon/calc` 0.11 has the wrong ability for 39 of the 88 Champions Megas (Floette-Mega "Flower Veil" instead of Fairy Aura). Eight new abilities are set but not modeled by the calc at all: Aura Guard, Dragonize, Eelevate, Fire Mane, Mega Sol, Piercing Drill, Special Order, Spicy Spray. Damage involving them is off; say so when it matters

These are the Lead Selector tab's limits too (its damage functions are reused
here), except that the Lead Selector still gives each opponent its eight
most-used moves at once and judges on the highest roll. Both give opponents
their most-used ability.

---

## partners

```bash
node cli/partners.js Sneasler                          # its 10 most common teammates
node cli/partners.js Sneasler Rillaboom --format regmd # for a core of up to five
node cli/partners.js "Charizard-Mega-Y" --top 15 --json
```

Names follow the usage file ("Charizard-Mega-Y", "Indeedee-F"; case and
punctuation don't matter). Two formes of one species are refused (Species
Clause), and a core member's other formes are never suggested.

**What the numbers mean.** Usage files keep each Pokémon's top 10 teammates as
pairwise counts. `withEach[core]` is the share of that core member's sets that
had the partner on the team; `null` (shown as "— (not top 10)") means the
partner was outside that member's top 10, so somewhere below its 10th. For one
Pokémon the list is exact. For several, the data can't say how many teams had
all of them at once: partners in every member's top 10 come first, then by
`avgPct`, the average of the pairwise shares with unknowns counted as 0. Say
that when quoting a core's partners.

**Where the data comes from.** Smogon files keep teammates in
`data/chaos-extra/<prefix>.json` (CLI only: in the files the site downloads they
would add about 50%, 207 → 309 KB gzipped across the seven files; the `count`
field that did go into them adds 3.6%). Files built by `import-limitless`
carry their own `Teammates`. A usage file without teammate data is refused
with the command that adds it.

**JSON shape**

```
{ format, source, notes?: string[],
  core: [{ name, usagePct, count }], missing: string[], noTeammates: string[],
  method: "single" | "pairwise-average",
  partners: [{ name, usagePct, avgPct, inEveryTop10, withEach: { [core]: pct | null } }] }
```

---

## candidates

```bash
node cli/candidates.js team.txt --slot 4                   # replace the member in slot 4
node cli/candidates.js five.txt                            # fill the sixth slot of a five-Pokémon team
node cli/candidates.js team.txt --slot 6 --format regmd --min-usage 1 --limit 20 --json
```

Tries every Pokémon in the usage file on its most-used set, keeps the ones
the legality checker accepts next to the other five (format banlist, Species
Clause, Item Clause), runs each through the same meta report as
`team-report`, and ranks them by team score. `--extra` works as in
`team-report`. The legality format follows the usage file (`--rules` to
override); `limitlessvgc2026regmd` checks against Reg M-D.

**A candidate's set** is its top spread, its most-used item that the team
doesn't already hold (none if all are taken; a Mega must keep its own stone),
its usual ability (a Mega's from `src/megaAbilities.js`), and its four
most-used moves. It is not tuned for the team, and for a Pokémon with little
usage it rests on few games: `usagePct` is there to weigh that, and
`--min-usage` skips rare ones.

**Ranking** is by facts first: the usage of unanswered opponents a candidate
answers (minus any it leaves unanswered), then the net usage it moves to a
better status, then the rough team score. Each lists what is still unanswered.

**Fixes and breaks** compare with the baseline: the team with the member
being replaced, or the five alone for an empty slot. `fixes` lists opponents
whose status improves (unanswered → thin → covered), `breaks` those that get
worse, each with its usage.

**JSON shape**

```
{ usageFormat, rulesFormat, source, slot, replacing, format, opponents, top, extra,
  ranking, scoreNote, baseline: { teamScore, with, unanswered: [{ name, usagePct }] },
  withoutSlot: { teamScore }, tried,
  skipped: [{ name, reason, as }],                     // opponents or candidates the calc can't build
  rejected: { [reason]: { count, examples: string[] } },   // e.g. "species-clause"
  candidates: [{ name, usagePct, speed, unansweredRemovedPct, unansweredAddedPct, stillUnanswered,
                 fixedUsagePct, brokenUsagePct, playsMega?, teamScore, delta,
                 set: { item, ability, nature, evs, moves },
                 fixes: [{ name, usagePct, from, to }], breaks: [...] }] }
```

It takes a few seconds: the five fixed members are calculated once, and each
candidate adds one row of calcs.

---

## PokéBench optimizer (`--optimize --json`)

```bash
node pokebench/index.js --mon Incineroar --nature Careful --evs 32/0/13/0/21/0 \
  --moves "Flare Blitz,Knock Off" --usage regmd --top 20 --optimize --json
node pokebench/index.js --mon Incineroar --month 2026-11 --prefix gen9championsvgc2026regmc --optimize   # text, from Smogon
```

`--usage` reads a local usage file (the same ids as `team-report --format`,
including `regmd` for tournament data) instead of fetching Smogon's with
`--month` / `--prefix`. `--ability` sets your Pokémon's ability (default: a
Mega's own, else the calc's default). Opponents get their most-used ability.

**Offense.** Your attacking stat (Atk or SpA, whichever the spread or base
stats favor) from 0 to 32 points under a neutral and a boosting nature; the
rest of `--evs` stays as given. For each opponent, move and nature, `steps`
lists the points where the KO tier goes up (`2hit-range` < `chance-2HKO` <
`2HKO` < `chance-OHKO` < `OHKO`, from the calc's KO text) and `firstPoints`
gives the fewest points for every tier, including ones a single step jumps
past. `fits` says whether that many points still fits in 66 with the rest of
the spread.

**Defense.** For each opponent move used on at least 10% of its sets, the
cheapest HP + Def (physical moves, and special moves that hit Def such as
Psyshock) or HP + SpD that survives its highest roll, under a neutral and a
boosting nature, found point by point. `pointsLeft` is what remains of 66.
`alreadySurvives` lists hits survived with nothing invested; `cannotSurvive`
those not survived even at 32 HP / 32 with the boosting nature.

**JSON shape**

```
{ source, nature, evs, mon, item, ability, moves, notes: string[],
  opponents: [{ name, usagePct, item, ability,
               spread: { nature, evs, source, sharePct } }],   // the spread thresholds use
  offense: { stat, natures, otherPoints,
             thresholds: [{ opponent, move, nature, stat,
                            steps: [{ points, tier, minPct, maxPct, fits }],
                            firstPoints: { [tier]: points } }] },
  defense: { natures, moveShareMin,
             thresholds: [{ opponent, move, movePct, defStat, nature, hp, points, total, pointsLeft, minPct, maxPct }],
             alreadySurvives: [{ opponent, move, movePct, maxPct }],
             cannotSurvive: [{ opponent, move, movePct, defStat, minPct, maxPct }] } }
```

Limits: one opponent spread and item each (its most-used; the text lists
each with its share and source; the standard check without `--optimize`
ranges over the calc page's archetypes instead); full HP, no
Intimidate, screens, terrain or stat stages; weather only from the attacker's
own ability. The defense search leaves your other stats at 0, so check the
whole spread with `team-report` afterwards. The text output uses the same
search (it used to report the first spread tried rather than the cheapest).

---

## validate-score

```bash
npm run import-limitless          # writes data/limitless/teams/ (records)
npm run validate-score            # text
npm run validate-score -- --json
```

Checks whether teams the meta report scores higher win more, on tournament
teams with records, without testing on data the choices were made on:

- **Split by date.** Events before `--test-from` (default 2026-12-09) are
  training; from then until `--exclude-from` (default 2026-12-13, events
  still running when the data was pulled) are the test. Teams with fewer
  than `--min-games` (4) games are left out.
- **The field comes from training events only**: their teams are aggregated
  into a usage file, and the top `--top` (40) are the opponents.
- **The roll rule is chosen on training teams** (a sample of
  `--train-sample`), by which correlates better with win rate. The test
  teams are scored once, with that rule.
- **Outcome**: win rate, (wins + ½ ties) / games. Compared by Spearman rank
  correlation, with 95% intervals that resample whole events (teams in one
  event share a field), and by the win rate of the bottom and top quartiles.
- **Predictors**: the rough score, the unanswered usage and the number of
  big threats from the report's summary, and a baseline that knows nothing
  about matchups: how popular the team's Pokémon are. The score is also
  given with popularity's effect removed.

**Result (2026-12-13, rerun after the field got every same-nature spread).** Training: 1,986 teams from 53 events (Dec 2–8).
Test: 1,178 teams from 28 events (Dec 9–12), 6.5 games each on average.

| Test events | Spearman with win rate | 95% CI | Win rate, bottom vs top quartile |
|---|---|---|---|
| Rough score | +0.12 | 0.06 to 0.19 | 46.0% vs 51.8% |
| Unanswered usage | −0.08 | −0.13 to −0.03 | 50.5% vs 47.9% |
| Big threats | −0.09 | −0.14 to −0.05 | 52.3% vs 45.7% |
| Popularity of its Pokémon (baseline) | −0.04 | −0.09 to +0.01 | 49.3% vs 48.3% |

With popularity removed, the score's correlation is 0.13. On training
teams the strict roll rule correlated 0.116 and the likely rule 0.094, a
difference well inside the noise; the procedure picked strict for the test.

Reading: there is a relationship and it isn't popularity, but it is weak.
The score orders teams slightly better than chance; a team in the top
quarter wins about 6 points more often than one in the bottom quarter, and
it explains around 1–2% of the variation in win rate. It is fit to break ties
between versions of a team, not to predict results; the unanswered list,
which correlates about as well, is the more readable fact to act on.

Limits: team lists have no spreads (borrowed or guessed, as for opponents);
a team's record over 4 to 10 games is mostly player skill and pairings, which
the data doesn't capture; and the events cover under two weeks of one
regulation.

---

## import-limitless

```bash
npm run import-limitless                                    # Reg M-D, events since 2026-12-02
npm run import-limitless -- --weight record --top-cut 8     # weight by win rate, top 8 only
npm run import-limitless -- --sets-out md-sets.txt          # also write an editable --extra file
npm run import-limitless -- --site                          # also refresh the copy the site serves
npm run team-report -- team.txt --format regmd              # then use it
```

Smogon's usage stats arrive a month behind, so a new regulation has none at
first. This builds a usage file for it from [Limitless](https://play.limitlesstcg.com)
tournament team lists instead, in the same shape as the Smogon files, at
`data/limitless/limitlessvgc2026regmd.json`. `team-report` finds it there
(`--format regmd` or the full id). With `--site` it also writes a trimmed copy
to `public/data/chaos/` (no teammates or spread sources), which the site serves
as "VGC 2026 Reg MD (tournaments)"; only a default import may (no `--top-cut`,
`--weight record`, `--named-only`, `--out` or `--until`). The CLI reads the
full copy in `data/limitless/` when both exist.

**Which events count.** Limitless doesn't tag a new regulation at first: Reg
M-D events are tagged `CUSTOM`, `M-C`, or nothing. An event from `--since` on
with team lists and at least `--min-players` (16) players is used when its
name says the regulation ("Reg M-D", "MD", "M/D", styled Unicode included),
or, unless `--named-only`, when its name gives no other regulation, at least
5% of its teams (and at least 2) use a Pokémon or item the previous
regulation banned, and at least 90% of its teams are legal under this one.
`info.events` lists every event used and why.

**Cleaning.** Players type their lists, so names are corrected where exactly
one correction fits: natures, a species' own abilities and learnable moves
(typos, or a unique prefix like "Dragon" → Dragon's Maw), items, and a
species written without the forme its Mega Stone needs ("Floette" holding
Floettite → Floette-Eternal). Every team then goes through the `legality`
checker (stat points aside), and illegal teams, including lists typed in
another language, are left out; `info.illegalReasons` counts why.

**Spreads are assumed.** Limitless lists have no stat points. Each Pokémon's
weight is split over every spread with its nature in the newest bundled
Smogon VGC file that has one, in that file's proportions (a Careful
Grimmsnarl counts toward both of the Careful spreads Reg M-C Bo3 players
use). Failing that, it goes to a spread guessed from its nature (32 in the
raised stat and the attacking stat, or HP and a defense for bulky and slow
natures). Each species' `SpreadSources` names the file every spread came
from, or `guess`; `info.spreadSources` counts Pokémon by source. Pokémon the
previous regulation banned are the ones that get guessed spreads. These are
spreads from an earlier regulation's ladder, not what tournament players ran,
and only the 5 most-used spreads each Smogon file keeps: the shares are of
those 5, while on the ladder they often cover well under half of a
Pokémon's sets (Charizard-Mega-Y's top two are 9% each). `team-report`
judges on the most-used one and names its source; its ranges come from the
calc page's archetypes and don't depend on these.

**Fields.** Per species: `usage` (share of teams), `count`, and counts for
`Moves`, `Items`, `Abilities` (ids, as in the Smogon files), `Natures`,
`Spreads` (with `SpreadSources`), and the top 10 `Teammates`. With `--weight record` each team counts
by its win rate instead of 1.

**Team records.** The script also writes `data/limitless/teams/<id>.json`:
every team it kept, with its event, date, placing, win-loss record and six
sets (no spreads; the lists have none). It is about 6 MB, so it is
git-ignored and rebuilt by rerunning the script (from the cache, without new
requests, within 30 days). It is what `validate-score` reads. Events still
running when the script ran have records that aren't final; events dated
today are best left out of any analysis.

**Privacy and limits.** Player names, usernames and countries are never
written: only placings and records are read. The API needs no key and allows
50 requests per 5 minutes; the script pauses when that runs out and caches
responses in the OS temp folder (`--refresh` skips the cache).
