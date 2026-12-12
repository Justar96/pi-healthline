# pi-healthline

A one-line, left-aligned statusline for [pi](https://github.com/earendil-works/pi) where every stat is colored by how healthy it is.

```
󰚩 claude-opus-5-5 󰧑 high  ● ▰▰▰▱▱▱▱▱▱▱ 120K/400K 30%  ● 85 t/s  ● 92% cache  ● ↑120K ↓8.4K  ● $0.42
```

## Install

```bash
pi install git:github.com/Justar96/pi-healthline
```

Pin a version with `@v1.0.0`. Remove with `pi remove git:github.com/Justar96/pi-healthline`.

## What it shows

| Segment | Meaning | Green → red |
|---|---|---|
| model | model id, thinking level (colored cool → hot), icon lights up while working | |
| context | tokens vs the **auto-compaction threshold** (not the raw window), gradient bar | ≤40% → ≥80% |
| speed | tok/s of the last reply, measured from the first streamed token | ≥60 → ≤15 |
| cache | session cache hit rate: cache reads / all prompt tokens | ≥80% → ≤40% |
| tokens | session input ↑ / output ↓ | neutral |
| cost | session cost | ≤$0.50 → ≥$5 |

Colors are blended from your theme's `success`, `warning` and `error` colors, so they follow theme switches. Segments with no data yet are hidden. On narrow terminals segments shorten and then drop by priority (tokens, cost, cache, speed first; model last) instead of being cut off.

Statuses from other extensions (`ctx.ui.setStatus`) are appended to the line. The folder and git branch lead the line unless [Omarchy](https://omarchy.org)'s pi extension already shows them in the editor border.

### cliproxyapi

With [`@router-for-me/pi-cliproxyapi-provider`](https://github.com/router-for-me/pi-cliproxyapi-provider) installed, its fast / ultra fast tier and pause state appear next to the model, and its elapsed-time status becomes a timer segment.

## Configure

Optional `~/.pi/agent/healthline.json` (or `$PI_CODING_AGENT_DIR/healthline.json`), applied on `/reload`:

```jsonc
{
  "icons": "auto",              // "auto" | "nerd" | "unicode" | "ascii"
  "autocompact": {
    "enabled": false,           // opt-in, see below
    "threshold": 400000,        // compact at this many context tokens
    "models": "claude|gemini"   // case-insensitive regex on the model id
  }
}
```

`icons: "auto"` uses Nerd Font icons when `fc-list` finds a Nerd Font, otherwise Unicode. Over SSH the font that matters is your local terminal's, so set it explicitly there. `HEALTHLINE_ICONS=ascii` overrides the file.

### Autocompact at a fixed size

Pi compacts when free context drops below `compaction.reserveTokens`, so on a 1M model it compacts near 1M. With `autocompact.enabled`, healthline writes a per-model override (`reserveTokens = contextWindow - threshold`) into `~/.pi/agent/settings.json` for every available model matching `models` whose window is larger than `threshold`. New models are picked up on each start; pi applies the change after `/reload`. Disabled by default, it never touches `settings.json`.

## License

MIT
