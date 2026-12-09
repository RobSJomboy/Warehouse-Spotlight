# Warehouse Spotlight

OBS show graphics for The Warehouse Games: Captains' League, Warehouse Cup and the other events. Every number comes from [Warehouse Reference](https://blitzball-platform-lucasdaversas-projects.vercel.app/). It's built in the same mould as Savant Spotlight: a control page plus a 1920×1080 display, two looks, and the Jomboy relay.

## Pages

- `control.html` is the operator's page. It has a live preview, the room code, and buttons to copy the OBS links.
- `display.html?room=<room>` is the OBS Browser Source, 1920×1080:
  - `&layer=panel` shows the graphic only.
  - `&layer=ticker` shows the bottom ticker only (transparent).
  - `&bg=clear` forces a transparent background.

## What it shows

| Mode | Graphics |
|---|---|
| Players | Player card (every sport, with a league rank under each stat, plus titles and MVPs), percentile ranks, season by season, game log. Compare two players for a head-to-head tale of the tape. |
| Teams | Team card (record, titles, event by event, best player by category), standings, results, team leaders. Compare two teams for their record against each other. |
| League | Leaderboard for any stat, league leaders by sport, champions with MVPs, standings, results. |
| Draft pool | The Seasons 1–3 pool one-sheet: rankings by any metric, a draft profile per player, where the winners came from, steals and reaches. |

- **Scope:** Captains' League, Warehouse Cup, Other or All; any sport; one season or every season combined (career).
- **Looks:** *Between cams* (400–1520 × 48–895, the Savant Spotlight frame) or *Column (All-JM)* (1392–1920 × 38–1042).
- **Ticker:** everyone's numbers, leaders, results, standings, or all of them. It follows the graphic's scope or uses its own.
- **Auto-cycle:** the ticked graphics, every player in the list, teams, seasons, or leaderboard stats. Both screens run off a shared clock, so the cycle keeps going if the control page closes.

## Live data

`tools/scrape.py` reads the public pages and writes `data/wh.json`:

- Pages read: leagues, every season (standings, games, full stat tables), and every game box score.
- Scheduled runs come from `.github/workflows/scrape.yml`:
  - every 10 minutes;
  - a full re-check of every game nightly;
  - a **Run workflow** button on the repo's Actions tab, for game night.
- It commits only when a number changed.
- Displays re-read the file every 90 seconds and redraw on their own.

A new Captains' League event shows up with no code change. It appears on the CL league pages and gets numbered by year (2024 = Season 1). Season names live in `CL_NICK` in `wh.js`: Captains League, Season 2 ‘The Deuce’, Season 3 ‘The Deuce 2’, Season 4 ‘The Quartet’. A season past the list shows as "Season N" until you add its name.

How the numbers are put together:

- Career totals are summed from season lines, and the rates are recomputed. The scraper was checked against every pitching line on the site: 154 checked, 0 mismatches. Early Blitzball Battles used 2-out innings ("4.1" means 4½), and that is handled.
  - AVG, OBP, SLG and OPS are recomputed from the counts.
  - ERA = ER × 2 ÷ IP. WHIP = (BB + H) ÷ IP.
  - SV% = SV ÷ SA. GAA = GA ÷ GP.
  - Out rate = outs ÷ (throws − faults). Catch rate = catches ÷ (catches + outs charged).
  - OPS+ is the site's own number for a single season. Across seasons it is the PA-weighted average.
- Wallball has no season tables on the site yet, so its lines are added up from the box scores.
- Ranks for rate stats count only qualified players: at least 35% of a regular's workload in that pool.
- Dress rehearsals are listed but kept out of careers, leaders and the ticker.

`data/pool.json` is the Seasons 1–3 draft-pool one-sheet. Draft boards aren't on the site, so it's static: update it by hand after a draft.

## Run locally

```bash
python3 tools/scrape.py        # FULL=1 to refetch every game
python3 -m http.server 8141    # then open http://localhost:8141/control.html
```

Bump `BUILD` in `wh.js` and the `?v=` in `control.html` and `display.html` on every deploy. An OBS display with an older build reloads itself.

## Stats refresh (runs on Rob's Mac)

The GitHub Action couldn't be added: the saved GitHub login can't push workflow files. A launchd agent on the Mac does the same job instead:

- `~/Library/LaunchAgents/com.jomboy.warehouse-stats.plist` runs `~/.warehouse-stats/refresh.sh` every 10 minutes.
- The script uses its own clone, `~/.warehouse-stats/repo`, because macOS blocks background jobs from reading Downloads. It scrapes and pushes `data/wh.json` only when a stat changed. From 3:00 to 3:09 AM it does a FULL run.
- Log: `~/Library/Logs/warehouse-stats.log`. Stop it with `launchctl bootout gui/$(id -u)/com.jomboy.warehouse-stats`.
- It only runs while the Mac is awake and online. **Pull before editing here**, because the Mac pushes stats commits.
