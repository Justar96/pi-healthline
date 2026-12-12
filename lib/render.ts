// Pure rendering: a Stats snapshot + theme + config → one statusline string.
// No pi runtime state here, so the extension, the screenshot script and tests
// all draw through the same code.

import type { Theme } from "@earendil-works/pi-coding-agent";
import { type Color, mixColors, styleText, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import type { Config, Icons, SegmentId } from "./config.ts";

export type Tier = "priority" | "ultrafast";

export interface Stats {
  folder?: string;
  branch?: string | null;
  model?: { id: string; reasoning: boolean };
  thinking?: string;
  /** Agent is running: model icon lights up, timer in accent. */
  working?: boolean;
  tier?: Tier;
  paused?: boolean;
  /** Context tokens now, and the auto-compaction threshold (or window). */
  context?: { tokens?: number; limit?: number };
  autocompactOff?: boolean;
  /** Estimated turns until auto-compaction at the recent growth rate. */
  turnsLeft?: number;
  elapsed?: string;
  speed?: { tps: number; live: boolean };
  /** Session cache hit rate, 0-100. */
  cacheHit?: number;
  input?: number;
  output?: number;
  cost?: number;
  statuses?: string[];
}

const GAP = "  ";
/** Dropping a segment costs this much more than shortening it. */
const DROP_PENALTY = 30;

// ── helpers ─────────────────────────────────────────────────────────────────
const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
/** 0 at `good`, 1 at `bad`, linear in between (works in either direction). */
export const badness = (value: number, good: number, bad: number) => clamp01((value - good) / (bad - good));
/** "icon text", or just "text" when the icon set has no icon for it. */
const ic = (icon: string, text: string) => (icon ? `${icon} ${text}` : text);

export function fmt(n: number): string {
  if (n < 1000) return `${n}`;
  if (n < 10_000) return `${(n / 1000).toFixed(1)}K`;
  if (n < 1_000_000) return `${Math.round(n / 1000)}K`;
  return `${(n / 1_000_000).toFixed(1)}M`;
}

/** success → warning → error, blended in OKLCH. */
export function health(theme: Theme, bad: number): Color {
  const { success, warning, error } = theme.colors;
  const t = clamp01(bad);
  return t < 0.5 ? mixColors(success, warning, t * 2, "oklch") : mixColors(warning, error, (t - 0.5) * 2, "oklch");
}

/** Thinking level cool → hot: off dim · minimal muted · low success · medium accent · high warning · xhigh orange · max error. */
function thinkingColor(theme: Theme, level: string): Color | undefined {
  const c = theme.colors;
  return {
    minimal: c.muted,
    low: c.success,
    medium: c.accent,
    high: c.warning,
    xhigh: mixColors(c.warning, c.error, 0.5, "oklch"),
    max: c.error,
  }[level];
}

// ── layout ──────────────────────────────────────────────────────────────────
interface Segment {
  full: string;
  /** Narrower variant used before the segment is dropped. */
  short?: string;
  /** Higher stays longer when space runs out. */
  priority: number;
}

/**
 * Join segments into `width`. Shrink steps (shorten a segment, or drop it) run
 * cheapest first, where a step costs the segment's priority, plus
 * DROP_PENALTY for a drop; so a low-priority segment is dropped before a
 * high-priority one is shortened. The top segment is never dropped; whatever
 * is left is truncated.
 */
export function fit(segments: Segment[], width: number, ellipsis: string): string {
  if (!segments.length) return "";
  const items = segments.map((s) => ({ ...s, text: s.full, dropped: false }));
  const line = () =>
    items
      .filter((i) => !i.dropped)
      .map((i) => i.text)
      .join(GAP);
  const top = items.reduce((a, b) => (b.priority > a.priority ? b : a), items[0]);

  const steps: { cost: number; apply: () => void }[] = [];
  for (const item of items) {
    if (item.short) steps.push({ cost: item.priority, apply: () => void (item.text = item.short!) });
    if (item !== top) steps.push({ cost: item.priority + DROP_PENALTY, apply: () => void (item.dropped = true) });
  }
  steps.sort((a, b) => a.cost - b.cost);

  for (const step of steps) {
    if (visibleWidth(line()) <= width) return line();
    step.apply();
  }
  return truncateToWidth(line(), width, ellipsis);
}

// ── render ──────────────────────────────────────────────────────────────────
export function renderLine(stats: Stats, theme: Theme, config: Config, icons: Icons, width: number): string {
  const on = (id: SegmentId) => config.segments[id];
  const mode = theme.getColorMode();
  const paint = (color: Color, s: string) => styleText(s, { fg: color }, mode);
  const dim = (s: string) => theme.fg("dim", s);
  const muted = (s: string) => theme.fg("muted", s);
  const dotted = (color: Color, value: string) => `${paint(color, icons.dot)} ${paint(color, value)}`;
  const neutral = (value: string) => `${dim(icons.dot)} ${muted(value)}`;
  const orange = () => mixColors(theme.colors.warning, theme.colors.error, 0.5, "oklch");
  const segments: Segment[] = [];

  // Folder + branch
  if (on("folder") && stats.folder) {
    const branchText = stats.branch ? ` ${ic(icons.branch, stats.branch)}` : "";
    segments.push({
      full: dim(ic(icons.folder, stats.folder) + branchText),
      short: dim(stats.folder.split("/").pop() + branchText),
      priority: 20,
    });
  }

  // Model · thinking · tier/pause
  if (on("model")) {
    const icon = icons.model ? `${stats.working ? theme.fg("accent", icons.model) : dim(icons.model)} ` : "";
    const name = theme.bold(theme.fg("text", stats.model?.id ?? "no-model"));
    let extras = "";
    let shortExtras = "";
    if (stats.model?.reasoning && stats.thinking) {
      const color = thinkingColor(theme, stats.thinking);
      const text = ic(icons.think, stats.thinking);
      extras += ` ${color ? paint(color, text) : dim(text)}`;
      shortExtras += ` ${color ? paint(color, stats.thinking) : dim(stats.thinking)}`;
    }
    if (stats.tier) {
      const label = stats.tier === "ultrafast" ? "ultra fast" : "fast";
      extras += ` ${theme.fg("warning", ic(icons.fast, label))}`;
      shortExtras += ` ${theme.fg("warning", icons.fast || label)}`;
    }
    if (stats.paused) {
      extras += ` ${paint(orange(), ic(icons.pause, "paused"))}`;
      shortExtras += ` ${paint(orange(), icons.pause || "paused")}`;
    }
    segments.push({ full: icon + name + extras, short: name + shortExtras, priority: 100 });
  }

  // Context vs auto-compaction threshold, gradient bar
  const { tokens, limit } = stats.context ?? {};
  if (on("context") && tokens && limit) {
    const cells = config.barCells;
    const pct = (tokens / limit) * 100;
    const filled = Math.min(cells, Math.round((pct / 100) * cells));
    let bar = "";
    for (let i = 0; i < cells; i++) {
      bar += i < filled ? paint(health(theme, badness(((i + 1) / cells) * 100, 40, 80)), icons.barFull) : dim(icons.barEmpty);
    }
    const c = health(theme, badness(pct, 40, 80));
    const value = paint(c, `${fmt(tokens)}/${fmt(limit)} ${Math.round(pct)}%`);
    segments.push({ full: `${paint(c, icons.dot)} ${bar} ${value}`, short: dotted(c, `${Math.round(pct)}%`), priority: 90 });
  } else if (on("context") && limit) {
    segments.push({ full: neutral(ic(icons.compact, fmt(limit))), priority: 15 });
  }
  if (stats.autocompactOff) {
    segments.push({ full: theme.fg("warning", "no autocompact"), short: theme.fg("warning", "no ac"), priority: 85 });
  }

  // Turns until auto-compaction
  if (on("trend") && stats.turnsLeft !== undefined) {
    const n = Math.max(1, Math.round(stats.turnsLeft));
    const text = n > 99 ? "99+" : `~${n}`;
    const c = health(theme, badness(n, 15, 2));
    segments.push({
      full: `${paint(c, icons.trend)} ${paint(c, `${text} ${n === 1 ? "turn" : "turns"}`)}`,
      short: paint(c, `${icons.trend}${text}`),
      priority: 60,
    });
  }

  // Run timer
  if (on("timer") && stats.elapsed) {
    const timer = ic(icons.timer, stats.elapsed);
    segments.push({ full: stats.working ? theme.fg("accent", timer) : muted(timer), priority: 70 });
  }

  // Speed: live estimate (~) while streaming, exact after
  if (on("speed") && stats.speed) {
    const { tps, live } = stats.speed;
    segments.push({ full: dotted(health(theme, badness(tps, 60, 15)), `${live ? "~" : ""}${Math.round(tps)} t/s`), priority: 50 });
  }

  // Cache, tokens, cost
  if (on("cache") && stats.cacheHit !== undefined) {
    const hit = Math.round(stats.cacheHit);
    const c = health(theme, badness(hit, 80, 40));
    segments.push({ full: dotted(c, `${hit}% cache`), short: dotted(c, `${hit}%c`), priority: 40 });
  }
  if (on("tokens") && (stats.input || stats.output)) {
    segments.push({ full: neutral(`${icons.up}${fmt(stats.input ?? 0)} ${icons.down}${fmt(stats.output ?? 0)}`), priority: 10 });
  }
  if (on("cost") && stats.cost) {
    segments.push({ full: dotted(health(theme, badness(stats.cost, 0.5, 5)), `$${stats.cost.toFixed(2)}`), priority: 35 });
  }

  // Other extensions' statuses
  if (on("statuses") && stats.statuses?.length) segments.push({ full: stats.statuses.join(" "), priority: 30 });

  return fit(segments, width, dim(icons.ellipsis));
}
