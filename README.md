# K Calc — Champions Format Toolsuite
### Competitive Pokémon Analysis Tools

A collection of web tools and a CLI for competitive Pokémon doubles analysis, built for the **Champions format** (32 EV cap per stat).

**Live app:** https://khalilsg.github.io/

All tools use `@smogon/calc` for damage calculations. Champions-format EVs (0–32) are scaled to standard equivalents before passing to the calc engine — 32 Champions EVs produce the same stat as 252 standard EVs.

For architecture and implementation details, see the [design doc](docs/DESIGN.md).

---

## Tools

| Tool | What it does |
|------|-------------|
| **K Calc** | Paste your team and pick opponents — see all offensive/defensive matchups, speed tiers, and lead recommendations, updated live as field conditions change |
| **Team Builder** | Visual slot-by-slot team editor; exports a Showdown paste or loads directly into K Calc |
| **PokéBench** | Web and CLI tool — benchmark a Pokémon against real Smogon usage data |
| **Compare** | Side-by-side base stat butterfly chart + full Champions movepools for any two Pokémon |
| **PokéFinder** | Filter Champions-legal Pokémon — or the whole Pokédex — by moves, ability, and typing; sort results by any stat |
| **OHKO Calc** | Find the exact Atk/SpA stat needed to guarantee an OHKO on each opponent with a given move |
| **Match History** | Log and review matches with per-game results, team snapshots, and TSV export |

---

## K Calc (Web App)

**Demo mode** (pre-loaded team, no setup required): https://khalilsg.github.io/demo/

### Analysis Tabs

| Tab | Description |
|-----|-------------|
| **My Offense** | Offensive calcs for every move vs. opponent defensive archetypes. When any Battle Tracker stage is active, switches to live-stage results. |
| **My Offense: Expanded** | Full ±6 stage grid per move. Live tracker stages highlight the matching cell. |
| **My Defense** | Incoming damage from each opponent's three most-used attacking moves in the chosen format's usage data (old bundled sets only for a Pokémon no bundled format has). Logged moves appear first with a LIVE badge. |
| **My Defense: Expanded** | Full ±6 stage grid for incoming moves. Live-tracked moves also show their full stage grid. |
| **Matchup Lookup** | Select any pair (your Pokémon vs. one opponent) to instantly see offense + defense calcs at current live stages. |
| **Speed Ladder** | Visualizes your team vs. opponent speeds across min/max/scarf/tailwind scenarios. Reflects live Spe stage changes. |
| **Summary** | Alert flags, opponent sets & threats, then key threats and opportunities grouped by Pokémon pair. |
| **Lead Selector** | Scores all 15 lead pairs from your team against the opponent's six, using the chosen format's usage data (see `docs/lead-selector.md`). |

When Battle Tracker stat stages are active, My Offense and My Defense switch to live-stage results while keeping the same two archetype bars per move (Max/Min), read from precomputed ±6 stage grids.

### Summary Flags

The top of the Summary tab warns about notable opponent **Abilities** (e.g. Levitate, Defiant, Competitive, Unaware, Contrary) and **Moves** (e.g. Fake Out, Trick Room, Tailwind, Encore). Ability flags come from the full PS Pokédex ability list; move flags come from chaos usage data. Edit the `ALERT_MOVES` / `ALERT_ABILITIES` sets at the top of `src/ui/summary.js` to change the lists.

### Battle Tracker (Persistent Sidebar)

Real-time state tracking that updates all tabs without re-running the full analysis.

- **Stat stages:** ±1 adjustors for Atk, SpA, Def, SpD, Spe on every card (±6 range). Global reset per Pokémon.
- **Helping Hand:** Per-Pokémon toggle (highlights gold). Applies a 1.5× damage boost to that Pokémon's outgoing calcs.
- **KO / Remove (✕):** Removes a Pokémon from the tracker and strips it from all analysis tabs instantly. Removed Pokémon are still remembered — Save Match records the full rosters from analysis time.
- **Weather:** Mutually exclusive toggles for Sun, Rain, Sand, Snow. Triggers immediate re-analysis.
- **Screens:** Reflect and Light Screen for both your side and opponent's side.
- **Friend Guard:** Separate toggles for your side and the opponent's side. Halves all incoming damage to that side.
- **Opponent move log:** Type a move name to log it. Immediately calculates damage against your full team and displays it with a LIVE badge in the Defense tabs.

### Team Management

- **Presets** — bundled teams from the `teams/` folder
- **My Teams** — saved to `localStorage` under `kcalc_teams`, shared with Team Builder (teams saved on either page appear on both)
- **Save** — prompts with a default name built from the team's Pokémon, alphabetical, joined by ` / `
- **Share** — copies a link with the team base64-encoded in a `?team=` parameter
- **Save Match** — post-match modal (from the Battle Tracker) recording outcome, both teams, loss reasons, and a note into Match History

### Team Format

Standard Pokémon Showdown export with optional tags on the first line:

- **Stat boost tags** — `[+1 SpA]`, `[+2 SpA]`, `[-1 Spe]` etc. Tests each as a separate scenario in My Offense.
- **Nature line** — both `Bold Nature` and `Nature: Bold` forms are accepted.
- **Nicknames** — Showdown's `Nickname (Species) (M) @ Item` first line is read as the species.

```
Blastoise-Mega @ Blastoisinite [+2 SpA] [+2 Spe]
Ability: Mega Launcher
EVs: 32 SpA / 2 SpD / 32 Spe
Modest Nature
- Protect
- Dark Pulse
- Water Spout
- Shell Smash

Alakazam-Mega @ Alakazite [+2 SpA]
Ability: Trace
EVs: 32 SpA / 2 SpD / 32 Spe
Timid Nature
- Dazzling Gleam
- Focus Blast
- Psychic
- Protect
```

Pre-loaded team presets live in the `teams/` folder as plain `.txt` files.

### Analysis Logic

**Offensive Archetypes** (opponent's possible defensive spreads)

| Label | Nature | EVs |
|-------|--------|-----|
| Max SpDef | Calm | 32 HP / 32 SpD |
| Max Def | Bold | 32 HP / 32 Def |
| Min Defense | Serious | 0 HP / 0 Def / 0 SpD |

Special moves are tested against Max SpDef + Min Defense. Physical moves are tested against Max Def + Min Defense.

**Non-standard attacking stats:** Body Press scales with the user's Defense; all live-stage views and the OHKO Calc account for this via `getOffensiveStat()` in `src/calcEngine.js` (extend its `MOVE_OFFENSIVE_STAT` map for similar moves).

**Defensive Archetypes** (opponent's possible offensive spreads)

| Label | Nature | EVs |
|-------|--------|-----|
| Max SpAtk | Modest | 32 SpA |
| Max Atk | Adamant | 32 Atk |
| Min Offense | Serious | 0 Atk / 0 SpA |

**Speed Scenarios**

| Label | Nature | EVs |
|-------|--------|-----|
| Max Speed | Jolly | 32 Spe |
| Max Speed (Neutral) | Serious | 32 Spe |
| Min Speed | Serious | 0 Spe |

Additional scenarios: +1/+2 speed stages, -1/-2 speed stages, Choice Scarf, Tailwind.

### Name Aliases

| Input | Resolves To |
|-------|-------------|
| Pokémon-H | Pokémon-Hisui |
| Pokémon-G | Pokémon-Galar |
| Tauros-P | Tauros-Paldea-Combat |
| Tauros-B | Tauros-Paldea-Blaze |
| Tauros-A | Tauros-Paldea-Aqua |
| Aegislash | Aegislash-Both |

Typos within edit distance 4 are automatically corrected. Item names are validated against the calc's item database; unrecognized names are dropped.

### Moves Skipped in Offense Calcs

Protect, Wide Guard, Quick Guard, Parting Shot, Taunt, Encore, Tailwind, After You, Follow Me, Helping Hand

Edit `MOVES_TO_SKIP` in `src/calcEngine.js` to change this list.

---

## Team Builder

Visual team editor for Champions-legal teams. Select up to 6 Pokémon slot by slot, then load the result directly into K Calc or copy it as a Showdown paste.

### Slot cards

Each slot card includes:

- **Pokémon autocomplete** — searches the full Champions-legal species list including Mega forms
- **Base stats display** — shown automatically after selecting a species; HP/Atk/Def/SpA/SpD/Spe with color tiers (red < 60, orange < 80, grey < 100, green ≥ 100) and a BST total
- **Item** — free-text input
- **Ability** — dropdown populated with the selected Pokémon's legal abilities
- **Nature** — dropdown sorted by boosted stat then lowered stat; 20 stat-affecting natures + Serious (neutral)
- **EVs** — 6 inputs (0–32 each), one per stat
- **Moves** — 4 autocomplete inputs; shows the full Champions-legal moveset on focus without requiring any text

### My Teams

A bar above the slots with a **Load a saved team…** dropdown (presets + saved teams), **SAVE TEAM**, and **DELETE**. Saved teams live in the same `localStorage` store K Calc uses (`kcalc_teams`), so teams saved on either page appear on both. Loading a team clears all slots first, then imports it; saving suggests a default name from the slots' Pokémon (alphabetical, ` / `-delimited).

### Import from Paste

A collapsible section at the top accepts a Showdown-format paste and pre-fills all 6 slots, including item, ability, nature, EVs, and moves. All slots are cleared first, and the panel auto-closes on success.

### Export

- **LOAD INTO K CALC** — writes the paste to `localStorage` and navigates to K Calc, which picks it up automatically
- **COPY TEAM** — copies the full Showdown paste to clipboard
- **OPEN IN POKÉBENCH** — opens the team in PokéBench web

---

## PokéBench

Benchmark a Pokémon against real Smogon metagame usage data. Available as a web app and as a CLI.

**Web app:** https://khalilsg.github.io/pokebench/

### CLI Usage

```bash
node pokebench/index.js [options]
# or
npm run pokebench -- [options]
```

### Example

```bash
node pokebench/index.js \
  --mon "Dragapult" \
  --nature "Timid" \
  --evs "0/0/0/32/0/32" \
  --item "Choice Specs" \
  --month "2026-04" \
  --prefix "gen9championsvgc2026regmabo3" \
  --top 20
```

### Flags

| Flag | Description | Default |
|------|-------------|---------|
| `--mon` | Pokémon to benchmark | **Required** |
| `--month` | Smogon stats month (`YYYY-MM`) | **Required** |
| `--prefix` | Format prefix (see below) | **Required** |
| `--nature` | Nature | `Serious` |
| `--evs` | EV spread: `HP/Atk/Def/SpA/SpD/Spe` (Champions cap: 32/stat) | `0/0/0/0/0/0` |
| `--item` | Held item | None |
| `--moves` | Comma-separated moves (defaults to the Pokémon's top meta moves) | Auto |
| `--top` | Number of opponents to test against | `20` |
| `--opponents` | Comma-separated list of specific Pokémon; overrides `--top` | Off |
| `--test-items` | Comma-separated items to compare; overrides `--item` | Off |
| `--boosts` | Stat stage boosts, e.g. `"+2 SpA,-1 Spe"` | None |
| `--optimize` | Run EV optimization mode | Off |

### Finding the Right Prefix

If you use a wrong prefix, the tool prints the available options automatically. You can also browse `https://www.smogon.com/stats/{YYYY-MM}/chaos/` directly.

Common Champions prefixes:

| Format | Prefix |
|--------|--------|
| VGC 2026 Reg MA | `gen9championsvgc2026regma` |
| VGC 2026 Reg MA Bo3 | `gen9championsvgc2026regmabo3` |
| BSS Reg MA | `gen9championsbssregma` |

### Output

**Offensive Check** — your moves vs. each opponent's top items, from its max-Def or max-SpD spread to no bulk (the Analysis archetypes above). Shows the damage range, and the KO chance on its most-used spread.

**Defensive Check** — each opponent's top offensive moves vs. your spread, from no offense to max Atk or SpA. Shows incoming damage and whether you survive.

**Speed Audit** — your speed vs. each opponent's range, from no Speed points to max Speed with a +Spe nature.

### Item Comparison

```bash
node pokebench/index.js --mon "Blastoise-Mega" \
  --nature "Modest" --evs "0/0/0/32/2/32" \
  --month "2026-04" --prefix "gen9championsvgc2026regmabo3" \
  --test-items "Blastoisinite,Choice Specs,Life Orb"
```

### Optimization Mode

`--optimize` iterates EV investments and reports only the thresholds where KO status or survival flips — keeping output actionable rather than exhaustive.

**Offensive optimization:** tests all SpA/Atk values 0–32 × relevant natures. Reports the first EV value that achieves each KO tier per matchup.

**Defensive optimization:** tests HP × Def/SpD values × relevant natures. Reports the minimum investment needed to survive each threat.

---

## Agent Tools (CLI)

Two commands for checking a drafted team from a terminal or an AI agent — see [docs/agent-tools.md](docs/agent-tools.md).

```bash
npm run legality -- teams/sunsand.txt      # is every Pokémon, move, item, ability, and spread legal in the format?
npm run team-report -- teams/sunsand.txt   # which of the most-used Pokémon does the team answer, and which not?
npm run partners -- Sneasler Rillaboom      # who usually plays alongside them?
npm run candidates -- teams/sunsand.txt --slot 1   # which Pokémon would do most in slot 1?
```

Both accept `--format` and `--json`. For a regulation whose Smogon usage stats haven't arrived yet, `npm run import-limitless` builds usage data from tournament team lists (see the doc).

---

## Compare

Pick any two Champions-legal Pokémon to compare them side by side:

- **Butterfly chart** — base stats for both Pokémon on a shared axis; visually highlights where each one wins
- **Champions movepool diff** — three columns: moves only A can learn, moves both share, moves only B can learn

---

## PokéFinder

Filter Pokémon by the moves, ability, and/or typing they can bring. Useful for finding coverage options or scouting what can fill a specific role — in Champions, or across the whole Pokédex.

### How it works

1. Add one or more moves (with move-equivalency grouping for functionally identical moves, e.g. Acid Armor / Iron Defense / Shelter)
2. Optionally add an ability and up to two types
3. Click **FIND POKÉMON** — results show every Pokémon that satisfies all filters
4. Click any row to open that Pokémon's dex page (Serebii's Champions dex, or the Showdown dex for Pokémon outside Champions)

### Scope

By default the search covers Champions-legal Pokémon only. Three checkboxes widen or narrow it:

| Toggle | Effect |
|--------|--------|
| **Include Pokémon not in Champions** | Search the whole Pokédex. Adds a **Champ** column — ✓ legal in Champions, — not (yet) in it — that sorts like any other, so you can rank the full dex and see at a glance what's out of reach |
| **Fully evolved only** | All-Pokémon mode only, on by default — roughly a third of the dex is unevolved and would otherwise bury the results |
| **Hide mega evolutions** | Drops Mega and Primal formes |

Champions-legal Pokémon are always matched against the **Champions movepool**. Pokémon outside Champions are matched against **every generation's learnset** — anything cut from Scarlet/Violet has no Gen 9 movepool at all, so a strict Gen 9 lookup would report them as learning nothing. Treat a — row's movepool as "has learned this at some point," not as a legality claim.

All three toggles are remembered between visits.

### Result columns

| Column | What it shows |
|--------|--------------|
| Champ | Champions legality — ✓ legal, — not in Champions (all-Pokémon mode only) |
| HP / Atk / Def / SpA / SpD / Spe | Base stats |
| BST | Base Stat Total |
| eBST | Effective BST — BST minus the weaker offensive stat (min of Atk, SpA) |
| TR | Trick Room value — HP + Atk + Def + SpA + SpD + (100 − Spe) |
| Bulk | Full bulk — 2×HP + Def + SpD |
| Lo Blk | Low bulk — HP + min(Def, SpD) |

All columns are sortable. Hover any column header to see its formula.

---

## OHKO Calc

Given your Pokémon's species, item, and move, plus a list of opponents, finds the **minimum attacking stat value** (Atk, SpA — or Def for Body Press) that guarantees an OHKO on each opponent.

- Each opponent is checked against two spreads: the matching defensive archetype (Bold 32 HP/32 Def or Calm 32 HP/32 SpD) and neutral (Serious, 0 EVs)
- Achievable thresholds show the cheapest nature + Champions EV investment that reaches them
- Thresholds above the species' maximum stat are flagged **impossible**; immunities are flagged **no damage**
- Configurable ability, stat-stage boosts (yours and the opponent's), weather, terrain, Helping Hand, and opponent-side Reflect / Light Screen / Friend Guard
- **Add Top 50** fills the opponent list with the 50 most-used Pokémon from the bundled chaos data (default format); **Clear** empties it
- Assumes level 50 and full HP

---

## Match History

Log match results and review them later.

- Per-game win/loss/tie tracking with opponent team snapshots
- Loss reason tagging for pattern analysis
- TSV export for spreadsheet analysis

---

## Running Locally

```
npm install
npm run dev
```

Open http://localhost:5173/. All pages (K Calc, Team Builder, Compare, PokéFinder, OHKO Calc, Match History) are served from the same dev server.

### Deployment

Deployment is automatic: pushing to `main` triggers the **Deploy to GitHub Pages** workflow (`.github/workflows/deploy.yml`), which installs dependencies, runs `npm run build`, and publishes `dist/` to Pages. No manual build or `dist/` commit is needed.

### Tests

```
npm test
```

Runs the unit tests (Champions EV scaling, terrain modifiers, the lead selector, the legality checker, the meta report) and the PokéFinder browser test.

**Browser test.** `tests/pokefinder.e2e.test.js` drives the real PokéFinder page in headless Chromium against a Vite dev server it starts itself, covering the Champions / all-Pokémon scope switch, the legality column, the movepool split, and the filters. It needs a browser:

```
npx playwright install chromium
npm run test:e2e
```

Without one, the browser test is **skipped** rather than failed, so `npm test` still passes on a machine with no browsers installed. The three remote data files the page fetches (PS Pokédex, PS learnsets, Champions learnsets) are stubbed from `tests/fixtures/pokefinderData.js` — small, hand-built, and deterministic, so the test never touches the network and its assertions don't drift when Pokémon Showdown updates. Extend that fixture, not the assertions, when adding a case.

### Versioning

`src/version.js` holds the version shown in the nav bar and is bumped on every push that changes the app:

- Same-day follow-up pushes → increment the third number (2.0 → 2.0.1)
- First push of the day, minor change → increment the second number (2.0 → 2.1)
- New pages / major features → increment the first number (1.x → 2.0)

Docs-only and CI-only changes don't bump the version.

### Updating Smogon Chaos Data

K Calc and PokéBench pull their usage stats (common moves, spreads, items) from trimmed Smogon chaos JSON files served as static assets from `public/data/chaos/`. When new monthly stats drop on Smogon, run this script to fetch and update them:

```bash
# Update all three default Champions formats for a given month
npm run update-chaos -- --month 2026-04

# Update a single prefix only
npm run update-chaos -- --month 2026-04 --prefix gen9championsvgc2026regmabo3
```

The script fetches each format from `https://www.smogon.com/stats/{month}/chaos/{prefix}-0.json`, trims each species entry to its set count, its most-used ability, and the top 8 moves, 5 spreads, and 5 items (cutting file size ~85%), and writes the result to `public/data/chaos/`. Each species' top 10 teammates go to `data/chaos-extra/{prefix}.json` instead, for the `partners` CLI command: the site doesn't use them, and they would make each download about 50% larger. 404s (format not yet available for that month) are skipped automatically.

Default prefixes updated when no `--prefix` is given:

| Format | Prefix |
|--------|--------|
| VGC 2026 Reg MA Bo3 | `gen9championsvgc2026regmabo3` |
| VGC 2026 Reg MA | `gen9championsvgc2026regma` |
| BSS Reg MA | `gen9championsbssregma` |

After running, commit the updated files and push — the deploy workflow rebuilds and publishes automatically:

```bash
git add public/data/chaos/ data/chaos-extra/
git commit -m "Update Smogon chaos data for YYYY-MM"
git push origin main
```

If a new format prefix is added, also add it to `KNOWN_FORMATS` in `src/leadSelector/chaos.js` (the first entry is the site-wide default) and to `DEFAULT_PREFIXES` in `scripts/update-chaos.js`.

### Tournament Data for a New Regulation

Smogon's stats arrive a month behind, so a new regulation starts with none. The site's **VGC 2026 Reg MD (tournaments)** format fills the gap from [Limitless](https://play.limitlesstcg.com) tournament team lists:

```bash
npm run import-limitless -- --site
```

This writes `public/data/chaos/limitlessvgc2026regmd.json`, trimmed exactly like the Smogon files (`src/usageTrim.js`), plus the full CLI copy in `data/limitless/`. The team lists give moves, items, abilities and natures but no stat points, so spreads are borrowed from earlier Smogon usage with the same nature (or guessed from the nature); the format dropdown says so. A weekly local task reruns the import and publishes it when it changes. A later regulation needs its own `KNOWN_FORMATS` entry (`source: 'limitless'`) and `--reg`.
