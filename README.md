# token-launch-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/ghdhdhhake/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/ghdhdhhake/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar over the sealed DefiLlama snapshot: 240 protocols that record no token yet — all 40 of the snapshot's watchlist plus 200 more the radar finds below and beside it — each ranked by an implied value and carrying a five-step farm plan. The value model prices every protocol the same way from the snapshot's own figures: the median market cap to TVL multiple of the tokenized protocols (by category where at least four of them price it, else by primary chain, else across the whole market; every comparable winsorized first), applied to the protocol's TVL, then adjusted by a bounded momentum factor from its seven-day TVL change, a maturity factor that credits a track record but eases off once a protocol has run years with no token, a breadth factor for the chains its TVL already spans, and a launch-probability discount built from scale, growth, breadth and age. No protocol is priced from its name. The dashboard is a static page with no network: a sortable, filterable board (category, chain, search, watchlist-only) and a detail view per protocol showing the model's factor breakdown and the farm plan, which is generated per protocol from its category's playbook, its chains' gas tiers, its TVL tier and its age.

## Run it

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input <kit>/input/snapshot.json
```

With no `--input`, the program reads the sealed snapshot at `/input/snapshot.json`. It writes `out/board.json`, the dashboard and its `rows.js` data under `out/dashboard/`, the screenshots under `out/screenshots/`, and `out/dossier.json`. The run is deterministic: two runs over the same snapshot write the same bytes.

---

<sub>Entered on [make.fun](https://make.fun/?ref=xyy46f9d&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
