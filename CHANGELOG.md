# Changelog

## 1.1.0

- `/healthline` command: settings panel with live preview, plus `show`/`hide`/`icons`/`bar`/`autocompact`/`models`/`status`/`reset` subcommands. Autocompact changes apply immediately (pi reloads).
- Live tok/s while a reply streams (`~` estimate), exact once it ends.
- Trend segment: estimated turns left before auto-compaction.
- Configurable segments and context bar width.
- Autocompact tracks the overrides it writes: turning it off or narrowing `models` removes them, user-written overrides are left alone.
- Rendering moved to `lib/render.ts`; README screenshot generated from it (`scripts/screenshot.ts`).

## 1.0.0

- One-line, left-aligned statusline replacing pi's footer.
- Health-colored stats (theme success → warning → error): context vs the auto-compaction threshold with a gradient bar, tok/s, cache hit rate, cost.
- Thinking level colored cool → hot; model icon lights up while the agent works.
- Responsive: segments shorten, then drop by priority on narrow terminals.
- Icons: Nerd Font, Unicode or ASCII (`icons` in `healthline.json`, auto-detected by default).
- Optional cliproxyapi integration: fast tier, pause state and run timer.
- Opt-in autocompact: compact matching models at a fixed token count.
