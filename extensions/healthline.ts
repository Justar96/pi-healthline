// pi-healthline: a left-aligned, one-line statusline with health-colored stats.
//
//   󰚩 claude-opus-5-5 󰧑 high  ● ▰▰▰▱▱▱▱▱▱▱ 120K/400K 30%  ● 85 t/s  ● 92% cache  ● ↑120K ↓8.4K  ● $0.42
//
// Each stat leads with a dot, and dot + value are colored by how healthy the
// stat is: a smooth OKLCH blend of the theme's success → warning → error
// colors, so it follows theme switches.
//
//   context   vs the auto-compaction threshold   green ≤40%  yellow 60%  red ≥80%
//             (the bar itself is a gradient along its length)
//   speed     tok/s of the last reply            green ≥60   yellow ~37  red ≤15
//   cache     session cache hit rate             green ≥80%  yellow 60%  red ≤40%
//   cost      session cost                       green ≤$0.5 yellow ~$3  red ≥$5
//
// The thinking level is colored cool → hot, and the model icon lights up while
// the agent works. Segments with no data yet are skipped. When the terminal is
// too narrow, segments shorten and then drop by priority (tokens first, model
// last) instead of being cut off mid-way.
//
// Optional integrations:
//   - Omarchy: when its pi extension (folder in the editor border) is absent,
//     the folder and git branch lead the line.
//   - cliproxyapi (@router-for-me/pi-cliproxyapi-provider): its fast / ultra
//     fast tier and pause state show next to the model, its elapsed-time status
//     becomes a timer segment.
//
// Icons: Nerd Font, Unicode or ASCII, see lib/config.ts.

import type { AssistantMessage } from "@earendil-works/pi-ai";
import { type ExtensionAPI, type ExtensionContext, FooterComponent, type Theme } from "@earendil-works/pi-coding-agent";
import { type Color, mixColors, styleText, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { AGENT_DIR, ICONS, type Icons, loadConfig } from "../lib/config.ts";

const HAS_OMARCHY = existsSync(join(AGENT_DIR, "extensions", "omarchy"));
const GAP = "  ";
const BAR_CELLS = 10;

// ── cliproxyapi ─────────────────────────────────────────────────────────────
// It keeps its fast/pause controllers on pi's FooterComponent prototype under
// this global symbol (see its extensions/fast-footer.ts).
const CPA_PATCH = Symbol.for("@router-for-me/pi-cliproxyapi-provider/fast-footer-patch");
const CPA_ELAPSED_STATUS = "tps";
const CPA_HIDDEN_STATUSES = new Set([CPA_ELAPSED_STATUS, "cliproxyapi-fast-refresh"]);

type Tier = "priority" | "ultrafast";
interface CpaController {
  isProviderModel?(model: unknown): boolean;
  getServiceTierFor?(model: unknown): Tier | undefined;
  isPaused?(): boolean;
}

function cliproxyState(model: unknown): { tier?: Tier; paused: boolean } {
  const state = (FooterComponent.prototype as unknown as Record<symbol, { controllers?: Set<CpaController> }>)[CPA_PATCH];
  let tier: Tier | undefined;
  let paused = false;
  for (const c of state?.controllers ?? []) {
    try {
      paused ||= !!c.isPaused?.();
      if (model && c.isProviderModel?.(model)) tier ??= c.getServiceTierFor?.(model);
    } catch {
      // Incompatible cliproxyapi version: show nothing for it.
    }
  }
  return { tier, paused };
}

// ── helpers ─────────────────────────────────────────────────────────────────
const stripAnsi = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, "");
const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
/** 0 at `good`, 1 at `bad`, linear in between (works in either direction). */
const badness = (value: number, good: number, bad: number) => clamp01((value - good) / (bad - good));
/** "icon text", or just "text" when the icon set has no icon for it. */
const ic = (icon: string, text: string) => (icon ? `${icon} ${text}` : text);

function fmt(n: number): string {
  if (n < 1000) return `${n}`;
  if (n < 10_000) return `${(n / 1000).toFixed(1)}K`;
  if (n < 1_000_000) return `${Math.round(n / 1000)}K`;
  return `${(n / 1_000_000).toFixed(1)}M`;
}

/** success → warning → error, blended in OKLCH. */
function health(theme: Theme, bad: number): Color {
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

interface Segment {
  full: string;
  /** Narrower variant used before the segment is dropped. */
  short?: string;
  /** Higher stays longer when space runs out. */
  priority: number;
}

/** Dropping a segment costs this much more than shortening it. */
const DROP_PENALTY = 30;

/**
 * Join segments into `width`. Shrink steps (shorten a segment, or drop it) run
 * cheapest first, where a step costs the segment's priority, plus
 * DROP_PENALTY for a drop; so a low-priority segment is dropped before a
 * high-priority one is shortened. The top segment is never dropped; whatever
 * is left is truncated.
 */
function fit(segments: Segment[], width: number, ellipsis: string): string {
  const items = segments.map((s) => ({ ...s, text: s.full, dropped: false }));
  const line = () => items.filter((i) => !i.dropped).map((i) => i.text).join(GAP);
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

// ── extension ───────────────────────────────────────────────────────────────
export default function (pi: ExtensionAPI) {
  let icons: Icons = ICONS.unicode;
  let firstToken: number | undefined;
  let tps: number | undefined;
  let working = false;
  let requestRender = () => {};

  // Token count at which pi auto-compacts the current model:
  // contextWindow - reserveTokens (model override > global > 16384).
  function compactAt(ctx: ExtensionContext): number | undefined {
    const model = ctx.model;
    if (!model?.contextWindow) return undefined;
    const c = pi.getSettings().compaction ?? {};
    if (c.enabled === false) return undefined;
    const override = c.modelOverrides?.[`${model.provider}/${model.id}`]?.reserveTokens;
    return Math.max(0, model.contextWindow - (override ?? c.reserveTokens ?? 16384));
  }

  function install(ctx: ExtensionContext) {
    ctx.ui.setFooter((tui, theme, footerData) => {
      requestRender = () => tui.requestRender();
      const unsubscribe = footerData.onBranchChange(requestRender);

      return {
        dispose: unsubscribe,
        invalidate() {},
        render(width: number): string[] {
          const mode = theme.getColorMode();
          const paint = (color: Color, s: string) => styleText(s, { fg: color }, mode);
          const dim = (s: string) => theme.fg("dim", s);
          const muted = (s: string) => theme.fg("muted", s);
          const dotted = (color: Color, value: string) => `${paint(color, icons.dot)} ${paint(color, value)}`;
          const neutral = (value: string) => `${dim(icons.dot)} ${muted(value)}`;
          const segments: Segment[] = [];

          // Folder + branch (Omarchy shows these in the editor border instead)
          if (!HAS_OMARCHY) {
            const folder = ctx.sessionManager.getCwd().replace(homedir(), "~");
            const branch = footerData.getGitBranch();
            const branchText = branch ? ` ${ic(icons.branch, branch)}` : "";
            segments.push({
              full: dim(ic(icons.folder, folder) + branchText),
              short: dim(folder.split("/").pop() + branchText),
              priority: 20,
            });
          }

          // Model · thinking · cliproxyapi tier/pause
          const model = ctx.model;
          const icon = icons.model ? `${working ? theme.fg("accent", icons.model) : dim(icons.model)} ` : "";
          const name = theme.bold(theme.fg("text", model?.id ?? "no-model"));
          let extras = "";
          let shortExtras = "";
          if (model?.reasoning) {
            const level = pi.getThinkingLevel();
            const color = thinkingColor(theme, level);
            const text = ic(icons.think, level);
            extras += ` ${color ? paint(color, text) : dim(text)}`;
            shortExtras += ` ${color ? paint(color, level) : dim(level)}`;
          }
          const cpa = cliproxyState(model);
          if (cpa.tier) {
            const label = cpa.tier === "ultrafast" ? "ultra fast" : "fast";
            extras += ` ${theme.fg("warning", ic(icons.fast, label))}`;
            shortExtras += ` ${theme.fg("warning", icons.fast || label)}`;
          }
          if (cpa.paused) {
            const orange = mixColors(theme.colors.warning, theme.colors.error, 0.5, "oklch");
            extras += ` ${paint(orange, ic(icons.pause, "paused"))}`;
            shortExtras += ` ${paint(orange, icons.pause || "paused")}`;
          }
          segments.push({ full: icon + name + extras, short: name + shortExtras, priority: 100 });

          // Context vs auto-compaction threshold, gradient bar
          const usage = ctx.getContextUsage();
          const limit = compactAt(ctx) ?? usage?.contextWindow ?? model?.contextWindow;
          if (usage?.tokens && limit) {
            const pct = (usage.tokens / limit) * 100;
            const filled = Math.min(BAR_CELLS, Math.round((pct / 100) * BAR_CELLS));
            let bar = "";
            for (let i = 0; i < BAR_CELLS; i++) {
              bar += i < filled ? paint(health(theme, badness(((i + 1) / BAR_CELLS) * 100, 40, 80)), icons.barFull) : dim(icons.barEmpty);
            }
            const c = health(theme, badness(pct, 40, 80));
            const value = paint(c, `${fmt(usage.tokens)}/${fmt(limit)} ${Math.round(pct)}%`);
            segments.push({
              full: `${paint(c, icons.dot)} ${bar} ${value}`,
              short: dotted(c, `${Math.round(pct)}%`),
              priority: 90,
            });
          } else if (limit) {
            segments.push({ full: neutral(ic(icons.compact, fmt(limit))), priority: 15 });
          }
          if (pi.getSettings().compaction?.enabled === false) {
            segments.push({ full: theme.fg("warning", "no autocompact"), short: theme.fg("warning", "no ac"), priority: 85 });
          }

          // cliproxyapi run timer
          const statuses = footerData.getExtensionStatuses();
          const elapsed = stripAnsi(statuses.get(CPA_ELAPSED_STATUS) ?? "").match(/Elapsed\s+(.+)/)?.[1]?.trim();
          if (elapsed) {
            const timer = ic(icons.timer, elapsed);
            segments.push({ full: working ? theme.fg("accent", timer) : muted(timer), priority: 70 });
          }

          // Speed of the last reply
          if (tps !== undefined) {
            segments.push({ full: dotted(health(theme, badness(tps, 60, 15)), `${Math.round(tps)} t/s`), priority: 50 });
          }

          // Session totals
          let input = 0;
          let output = 0;
          let cacheRead = 0;
          let cacheWrite = 0;
          let cost = 0;
          for (const e of ctx.sessionManager.getBranch()) {
            if (e.type === "message" && e.message.role === "assistant") {
              const u = (e.message as AssistantMessage).usage;
              input += u?.input ?? 0;
              output += u?.output ?? 0;
              cacheRead += u?.cacheRead ?? 0;
              cacheWrite += u?.cacheWrite ?? 0;
              cost += u?.cost?.total ?? 0;
            }
          }
          const prompt = input + cacheRead + cacheWrite;
          if (prompt > 0) {
            const hit = Math.round((cacheRead / prompt) * 100);
            const c = health(theme, badness(hit, 80, 40));
            segments.push({ full: dotted(c, `${hit}% cache`), short: dotted(c, `${hit}%c`), priority: 40 });
          }
          if (input || output) {
            segments.push({ full: neutral(`${icons.up}${fmt(input)} ${icons.down}${fmt(output)}`), priority: 10 });
          }
          if (cost > 0) {
            segments.push({ full: dotted(health(theme, badness(cost, 0.5, 5)), `$${cost.toFixed(2)}`), priority: 35 });
          }

          // Other extensions' statuses
          const other = [...statuses]
            .filter(([key]) => !CPA_HIDDEN_STATUSES.has(key))
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([, text]) => text);
          if (other.length) segments.push({ full: other.join(" "), priority: 30 });

          return [fit(segments, width, dim(icons.ellipsis))];
        },
      };
    });
  }

  pi.on("session_start", async (_event, ctx) => {
    icons = ICONS[loadConfig().icons];
    // Defer so this footer wins over any other footer regardless of load order.
    if (ctx.hasUI) setTimeout(() => install(ctx), 0);
  });

  pi.on("agent_start", async () => {
    working = true;
    requestRender();
  });

  pi.on("agent_end", async () => {
    working = false;
    requestRender();
  });

  pi.on("message_start", async (event) => {
    if (event.message.role === "assistant") firstToken = undefined;
  });

  pi.on("message_update", async () => {
    firstToken ??= performance.now();
  });

  pi.on("message_end", async (event) => {
    const msg = event.message;
    if (msg.role !== "assistant" || firstToken === undefined) return;
    if (msg.stopReason === "error" || msg.stopReason === "aborted") return;
    const seconds = (performance.now() - firstToken) / 1000;
    const tokens = msg.usage?.output ?? 0;
    if (seconds < 0.25 || tokens < 1) return;
    tps = tokens / seconds;
    requestRender();
  });

  pi.on("turn_end", async () => requestRender());
}
