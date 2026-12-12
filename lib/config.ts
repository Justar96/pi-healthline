// User config: ~/.pi/agent/healthline.json (or $PI_CODING_AGENT_DIR/healthline.json).
// Every key is optional; edit it with /healthline or by hand (then /reload).
//
// {
//   "icons": "auto",                 // "auto" | "nerd" | "unicode" | "ascii"
//   "barCells": 10,                  // width of the context bar
//   "segments": {                    // false hides a segment
//     "folder": true, "model": true, "context": true, "trend": true, "timer": true,
//     "speed": true, "cache": true, "tokens": true, "cost": true, "statuses": true
//   },
//   "autocompact": {
//     "enabled": false,              // opt-in: writes per-model overrides to settings.json
//     "threshold": 400000,           // compact at this many context tokens
//     "models": "claude|gemini"      // case-insensitive regex on the model id
//   }
// }
//
// The env var HEALTHLINE_ICONS overrides "icons".

import { execFileSync } from "node:child_process";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const AGENT_DIR = process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi", "agent");
export const CONFIG_PATH = join(AGENT_DIR, "healthline.json");

export const SEGMENTS = [
  "folder",
  "model",
  "context",
  "trend",
  "timer",
  "speed",
  "cache",
  "tokens",
  "cost",
  "statuses",
] as const;
export type SegmentId = (typeof SEGMENTS)[number];

export const ICON_MODES = ["auto", "nerd", "unicode", "ascii"] as const;
export type IconSetting = (typeof ICON_MODES)[number];
export type IconMode = Exclude<IconSetting, "auto">;

export interface Config {
  icons: IconSetting;
  barCells: number;
  segments: Record<SegmentId, boolean>;
  autocompact: { enabled: boolean; threshold: number; models: string };
}

export const DEFAULTS: Config = {
  icons: "auto",
  barCells: 10,
  segments: Object.fromEntries(SEGMENTS.map((s) => [s, true])) as Record<SegmentId, boolean>,
  autocompact: { enabled: false, threshold: 400_000, models: "claude|gemini" },
};

export interface Icons {
  model: string;
  think: string;
  fast: string;
  pause: string;
  timer: string;
  folder: string;
  branch: string;
  compact: string;
  trend: string;
  dot: string;
  barFull: string;
  barEmpty: string;
  up: string;
  down: string;
  ellipsis: string;
}

export const ICONS: Record<IconMode, Icons> = {
  nerd: {
    model: "\u{f06a9}", think: "\u{f09d1}", fast: "\u{f140b}", pause: "\u{f03e4}", timer: "\u{f051b}",
    folder: "\uf07b", branch: "\ue0a0", compact: "⟳", trend: "⇡",
    dot: "●", barFull: "▰", barEmpty: "▱", up: "↑", down: "↓", ellipsis: "…",
  },
  unicode: {
    model: "◆", think: "∴", fast: "»", pause: "‖", timer: "◷", folder: "", branch: "⎇", compact: "⟳", trend: "⇡",
    dot: "●", barFull: "▰", barEmpty: "▱", up: "↑", down: "↓", ellipsis: "…",
  },
  ascii: {
    model: "", think: "", fast: ">>", pause: "||", timer: "", folder: "", branch: "@", compact: "~", trend: "^",
    dot: "*", barFull: "#", barEmpty: "-", up: "in ", down: "out ", ellipsis: "...",
  },
};

let nerdFontCache: boolean | undefined;
/** Nerd Font installed locally? (Only a hint: over SSH the terminal's font is what matters.) */
function hasNerdFont(): boolean {
  if (nerdFontCache !== undefined) return nerdFontCache;
  try {
    const out = execFileSync("fc-list", [":", "family"], { encoding: "utf8", timeout: 2000, stdio: ["ignore", "pipe", "ignore"] });
    nerdFontCache = /nerd font|\bNF\b/i.test(out);
  } catch {
    nerdFontCache = false;
  }
  return nerdFontCache;
}

export function resolveIcons(setting: IconSetting): Icons {
  const env = process.env.HEALTHLINE_ICONS as IconSetting | undefined;
  const mode = env && env in ICONS ? env : setting;
  if (mode === "auto") return hasNerdFont() ? ICONS.nerd : ICONS.unicode;
  return ICONS[mode] ?? ICONS.unicode;
}

function readRaw(): Record<string, any> {
  try {
    const raw = JSON.parse(readFileSync(CONFIG_PATH, "utf8"));
    return raw && typeof raw === "object" ? raw : {};
  } catch {
    return {};
  }
}

export function loadConfig(): Config {
  const raw = readRaw();
  const ac = raw.autocompact ?? {};
  const segments = { ...DEFAULTS.segments };
  for (const id of SEGMENTS) if (typeof raw.segments?.[id] === "boolean") segments[id] = raw.segments[id];

  return {
    icons: (ICON_MODES as readonly string[]).includes(raw.icons) ? raw.icons : DEFAULTS.icons,
    barCells: Number.isInteger(raw.barCells) && raw.barCells >= 3 && raw.barCells <= 30 ? raw.barCells : DEFAULTS.barCells,
    segments,
    autocompact: {
      enabled: ac.enabled === true,
      threshold: Number.isSafeInteger(ac.threshold) && ac.threshold > 0 ? ac.threshold : DEFAULTS.autocompact.threshold,
      models: typeof ac.models === "string" && ac.models ? ac.models : DEFAULTS.autocompact.models,
    },
  };
}

/** Write the full config, keeping unknown keys a user may have added. */
export function saveConfig(config: Config): void {
  const raw = readRaw();
  const next = {
    ...raw,
    icons: config.icons,
    barCells: config.barCells,
    segments: { ...raw.segments, ...config.segments },
    autocompact: { ...raw.autocompact, ...config.autocompact },
  };
  const tmp = `${CONFIG_PATH}.tmp-${process.pid}`;
  writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`);
  renameSync(tmp, CONFIG_PATH);
}

export function modelPattern(config: Config): RegExp {
  try {
    return new RegExp(config.autocompact.models, "i");
  } catch {
    return new RegExp(DEFAULTS.autocompact.models, "i");
  }
}

/** "400K" / "1.2M" / "400000" → tokens. */
export function parseTokens(text: string): number | undefined {
  const m = text.trim().match(/^(\d+(?:\.\d+)?)\s*([km]?)$/i);
  if (!m) return undefined;
  const n = Number(m[1]) * (m[2].toLowerCase() === "m" ? 1_000_000 : m[2].toLowerCase() === "k" ? 1000 : 1);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : undefined;
}
