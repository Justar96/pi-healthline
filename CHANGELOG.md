# Changelog

## 1.0.0

- One-line, left-aligned statusline replacing pi's footer.
- Health-colored stats (theme success → warning → error): context vs the auto-compaction threshold with a gradient bar, tok/s, cache hit rate, cost.
- Thinking level colored cool → hot; model icon lights up while the agent works.
- Responsive: segments shorten, then drop by priority on narrow terminals.
- Icons: Nerd Font, Unicode or ASCII (`icons` in `healthline.json`, auto-detected by default).
- Optional cliproxyapi integration: fast tier, pause state and run timer.
- Opt-in autocompact: compact matching models at a fixed token count.
