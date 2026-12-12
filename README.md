# pi-healthline

A one-line, left-aligned statusline for [pi](https://github.com/earendil-works/pi) where every stat is colored by how healthy it is.

![pi-healthline in a few states](docs/screenshot.png)

## Install

```bash
pi install git:github.com/Justar96/pi-healthline
```

Pin a version with `@v1.1.0`. Update with `pi update --extensions`, remove with `pi remove git:github.com/Justar96/pi-healthline`.

## What it shows

| Segment | Meaning | Green → red |
|---|---|---|
| model | model id and thinking level (colored cool → hot); the icon lights up while the agent works | |
| context | tokens vs the **auto-compaction threshold** (not the raw window), with a gradient bar | ≤40% → ≥80% |
| trend | `⇡ ~6 turns`: turns left before auto-compaction, at the average growth of the last few turns | ≥15 → ≤2 |
| speed | tok/s from the first streamed token: `~` live estimate while the reply streams, exact after | ≥60 → ≤15 |
| cache | session cache hit rate: cache reads / all prompt tokens | ≥80% → ≤40% |
| tokens | session input ↑ / output ↓ | neutral |
| cost | session cost | ≤$0.50 → ≥$5 |

Colors are blended from your theme's `success`, `warning` and `error` colors, so they follow theme switches. Segments with no data yet are hidden. On narrow terminals, low-priority segments shorten or drop first (tokens, cost, cache, speed) so the model and context stay visible.

Statuses from other extensions (`ctx.ui.setStatus`) are appended. The folder and git branch lead the line unless [Omarchy](https://omarchy.org)'s pi extension already shows them in the editor border.

### cliproxyapi

With [`@router-for-me/pi-cliproxyapi-provider`](https://github.com/router-for-me/pi-cliproxyapi-provider) installed, its fast / ultra fast tier and pause state appear next to the model, and its elapsed-time status becomes a timer segment.

## Configure: `/healthline`

`/healthline` opens a settings panel with a live preview: icons, bar width, which segments to show, and autocompact. Or use a subcommand (tab-completes):

```text
/healthline show|hide <segment>        folder model context trend timer speed cache tokens cost statuses
/healthline icons auto|nerd|unicode|ascii
/healthline bar <cells>                context bar width, 3-30
/healthline autocompact on|off|400K    turn on / off, or set the threshold
/healthline models <regex>             models autocompact applies to
/healthline status | reset
```

Settings are saved to `~/.pi/agent/healthline.json` (or `$PI_CODING_AGENT_DIR/healthline.json`), which you can also edit by hand and `/reload`:

```jsonc
{
  "icons": "auto",              // "auto" | "nerd" | "unicode" | "ascii"
  "barCells": 10,
  "segments": { "tokens": false },   // any segment: false hides it
  "autocompact": {
    "enabled": false,           // opt-in, see below
    "threshold": 400000,        // compact at this many context tokens
    "models": "claude|gemini"   // case-insensitive regex on the model id
  }
}
```

`icons: "auto"` uses Nerd Font icons when `fc-list` finds a Nerd Font, otherwise Unicode. Over SSH the font that matters is your local terminal's, so set it explicitly there. `HEALTHLINE_ICONS=ascii` overrides the setting.

### Autocompact at a fixed size

Pi compacts when free context drops below `compaction.reserveTokens`, so a 1M model compacts near 1M. With autocompact on, healthline writes a per-model override (`reserveTokens = contextWindow - threshold`) into `~/.pi/agent/settings.json` for every available model matching `models` whose window is larger than `threshold`, and reloads pi when you change it from `/healthline`. New models are picked up on each start.

The overrides it writes are tracked in `healthline.state.json`: turning autocompact off, or narrowing `models`, removes exactly those again and leaves overrides you wrote yourself alone. Off by default, it never touches `settings.json`.

## Develop

The extensions import pi's packages, which pi provides at runtime. To typecheck or regenerate the screenshot, link them from your pi install, then:

```bash
ln -s ~/.pi/agent/install/releases/<version>/node_modules node_modules   # or npm i typescript @types/node + pi packages
npx tsc -p .                     # typecheck
bun scripts/screenshot.ts        # docs/screenshot.png via headless Chromium + a Nerd Font
```

`lib/render.ts` draws a line from a plain `Stats` object, so the screenshot and any tests use the same code as the extension.

## License

MIT
