// pi-healthline: a left-aligned, one-line statusline with health-colored stats.
//
//   󰚩 claude-opus-5-5 󰧑 high  ● ▰▰▰▱▱▱▱▱▱▱ 120K/400K 30%  ⇡ ~14 turns  ● 85 t/s  ● 92% cache  ● ↑120K ↓8.4K  ● $0.42
//
// This file collects the numbers from pi; lib/render.ts draws them and
// lib/command.ts is the /healthline command.
//
//   context   tokens vs the auto-compaction threshold, not the raw window
//   trend     turns left before auto-compaction, at the average growth of the
//             last few turns (reset by compaction and branch switches)
//   speed     tok/s from the first streamed token: a live ~estimate while the
//             reply streams (≈4 chars per token, or the provider's running
//             count when it sends one), the exact number once it ends
//   cache     cache reads / all prompt tokens, for the session
//
// Optional integrations: Omarchy (folder shown in its editor border instead)
// and cliproxyapi (fast tier, pause state, run timer).

import type { AssistantMessage } from "@earendil-works/pi-ai";
import { type ExtensionAPI, type ExtensionContext, FooterComponent } from "@earendil-works/pi-coding-agent";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { registerHealthlineCommand } from "../lib/command.ts";
import { AGENT_DIR, type Config, type Icons, loadConfig, resolveIcons, saveConfig } from "../lib/config.ts";
import { renderLine, type Stats, type Tier } from "../lib/render.ts";

const HAS_OMARCHY = existsSync(join(AGENT_DIR, "extensions", "omarchy"));
const TREND_SAMPLES = 6;
const LIVE_RENDER_MS = 250;
const CHARS_PER_TOKEN = 4;

// ── cliproxyapi ─────────────────────────────────────────────────────────────
// It keeps its fast/pause controllers on pi's FooterComponent prototype under
// this global symbol (see its extensions/fast-footer.ts).
const CPA_PATCH = Symbol.for("@router-for-me/pi-cliproxyapi-provider/fast-footer-patch");
const CPA_ELAPSED_STATUS = "tps";
const CPA_HIDDEN_STATUSES = new Set([CPA_ELAPSED_STATUS, "cliproxyapi-fast-refresh"]);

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

const stripAnsi = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, "");

// ── extension ───────────────────────────────────────────────────────────────
export default function (pi: ExtensionAPI) {
  let config: Config = loadConfig();
  let icons: Icons = resolveIcons(config.icons);
  let requestRender = () => {};
  let working = false;

  // speed
  let firstToken: number | undefined;
  let streamChars = 0;
  let streamTokens = 0;
  let lastLiveRender = 0;
  let speed: Stats["speed"];

  // trend: context tokens at each recent turn end
  let samples: number[] = [];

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

  function collect(ctx: ExtensionContext, footer: { branch: string | null | undefined; statuses: ReadonlyMap<string, string> }): Stats {
    const model = ctx.model;
    const usage = ctx.getContextUsage();
    const limit = compactAt(ctx) ?? usage?.contextWindow ?? model?.contextWindow;
    const tokens = usage?.tokens ?? undefined;

    let turnsLeft: number | undefined;
    if (samples.length >= 2 && tokens && limit) {
      const growth = (samples[samples.length - 1] - samples[0]) / (samples.length - 1);
      if (growth > 0) turnsLeft = Math.max(0, limit - tokens) / growth;
    }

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
    const cpa = cliproxyState(model);

    return {
      folder: HAS_OMARCHY ? undefined : ctx.sessionManager.getCwd().replace(homedir(), "~"),
      branch: footer.branch,
      model: model ? { id: model.id, reasoning: !!model.reasoning } : undefined,
      thinking: pi.getThinkingLevel(),
      working,
      tier: cpa.tier,
      paused: cpa.paused,
      context: { tokens, limit },
      autocompactOff: pi.getSettings().compaction?.enabled === false,
      turnsLeft,
      elapsed: stripAnsi(footer.statuses.get(CPA_ELAPSED_STATUS) ?? "").match(/Elapsed\s+(.+)/)?.[1]?.trim(),
      speed,
      cacheHit: prompt > 0 ? (cacheRead / prompt) * 100 : undefined,
      input,
      output,
      cost,
      statuses: [...footer.statuses]
        .filter(([key]) => !CPA_HIDDEN_STATUSES.has(key))
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([, text]) => text),
    };
  }

  let preview: (width: number) => string = () => "";

  function install(ctx: ExtensionContext) {
    ctx.ui.setFooter((tui, theme, footerData) => {
      requestRender = () => tui.requestRender();
      const unsubscribe = footerData.onBranchChange(requestRender);
      const line = (width: number) =>
        renderLine(
          collect(ctx, { branch: footerData.getGitBranch(), statuses: footerData.getExtensionStatuses() }),
          theme,
          config,
          icons,
          width,
        );
      preview = line;
      return {
        dispose: unsubscribe,
        invalidate() {},
        render: (width: number) => [line(width)],
      };
    });
  }

  registerHealthlineCommand(pi, {
    getConfig: () => config,
    setConfig(next) {
      config = next;
      icons = resolveIcons(config.icons);
      saveConfig(config);
      requestRender();
    },
    preview: (width) => preview(width),
  });

  pi.on("session_start", async (_event, ctx) => {
    config = loadConfig();
    icons = resolveIcons(config.icons);
    samples = [];
    // Defer so this footer wins over any other footer regardless of load order.
    if (ctx.hasUI) setTimeout(() => install(ctx), 0);
  });

  // ── trend ──
  pi.on("turn_end", async (_event, ctx) => {
    const tokens = ctx.getContextUsage()?.tokens;
    if (tokens) {
      // A drop means compaction or a branch switch: start over.
      if (samples.length && tokens < samples[samples.length - 1]) samples = [];
      samples = [...samples, tokens].slice(-TREND_SAMPLES);
    }
    requestRender();
  });
  pi.on("session_compact", async () => {
    samples = [];
  });
  pi.on("session_tree", async () => {
    samples = [];
  });

  // ── working ──
  pi.on("agent_start", async () => {
    working = true;
    requestRender();
  });
  pi.on("agent_end", async () => {
    working = false;
    requestRender();
  });

  // ── speed ──
  pi.on("message_start", async (event) => {
    if (event.message.role !== "assistant") return;
    firstToken = undefined;
    streamChars = 0;
    streamTokens = 0;
  });

  pi.on("message_update", async (event) => {
    const now = performance.now();
    firstToken ??= now;
    const e = event.assistantMessageEvent as { delta?: unknown } | undefined;
    if (typeof e?.delta === "string") streamChars += e.delta.length;
    streamTokens = (event.message as AssistantMessage).usage?.output ?? 0;

    const seconds = (now - firstToken) / 1000;
    const estimate = streamTokens > 0 ? streamTokens : streamChars / CHARS_PER_TOKEN;
    if (seconds < 0.5 || estimate < 1) return;
    speed = { tps: estimate / seconds, live: true };
    if (now - lastLiveRender >= LIVE_RENDER_MS) {
      lastLiveRender = now;
      requestRender();
    }
  });

  pi.on("message_end", async (event) => {
    const msg = event.message;
    if (msg.role !== "assistant" || firstToken === undefined) return;
    const seconds = (performance.now() - firstToken) / 1000;
    const tokens = msg.usage?.output ?? 0;
    firstToken = undefined;
    if (msg.stopReason === "error" || msg.stopReason === "aborted" || seconds < 0.25 || tokens < 1) {
      if (speed?.live) speed = { ...speed, live: false };
    } else {
      speed = { tps: tokens / seconds, live: false };
    }
    requestRender();
  });
}
