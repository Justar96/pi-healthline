// User config: ~/.pi/agent/healthline.json (or $PI_CODING_AGENT_DIR/healthline.json)
//
// {
//   "icons": "auto",                 // "auto" | "nerd" | "unicode" | "ascii"
//   "autocompact": {
//     "enabled": false,              // opt-in: writes per-model overrides to settings.json
//     "threshold": 400000,           // compact at this many context tokens
//     "models": "claude|gemini"      // case-insensitive regex on the model id
//   }
// }
//
// The env var HEALTHLINE_ICONS overrides "icons". Changes apply on /reload.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const AGENT_DIR = process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi", "agent");
export const CONFIG_PATH = join(AGENT_DIR, "healthline.json");

export type IconMode = "nerd" | "unicode" | "ascii";

export interface Config {
  icons: IconMode;
  autocompact: { enabled: boolean; threshold: number; models: RegExp };
}

export interface Icons {
  model: string;
  think: string;
  fast: string;
  pause: string;
  timer: string;
  folder: string;
  branch: string;
  compact: string;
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
    folder: "\uf07b", branch: "\ue0a0", compact: "⟳",
    dot: "●", barFull: "▰", barEmpty: "▱", up: "↑", down: "↓", ellipsis: "…",
  },
  unicode: {
    model: "◆", think: "∴", fast: "»", pause: "‖", timer: "◷", folder: "", branch: "⎇", compact: "⟳",
    dot: "●", barFull: "▰", barEmpty: "▱", up: "↑", down: "↓", ellipsis: "…",
  },
  ascii: {
    model: "", think: "", fast: ">>", pause: "||", timer: "", folder: "", branch: "@", compact: "~",
    dot: "*", barFull: "#", barEmpty: "-", up: "in ", down: "out ", ellipsis: "...",
  },
};

/** Nerd Font installed locally? (Only a hint: over SSH the terminal's font is what matters.) */
function hasNerdFont(): boolean {
  try {
    const out = execFileSync("fc-list", [":", "family"], { encoding: "utf8", timeout: 2000, stdio: ["ignore", "pipe", "ignore"] });
    return /nerd font|\bNF\b/i.test(out);
  } catch {
    return false;
  }
}

function readJson(): Record<string, any> {
  try {
    return JSON.parse(readFileSync(CONFIG_PATH, "utf8"));
  } catch {
    return {};
  }
}

export function loadConfig(): Config {
  const raw = readJson();
  const ac = raw.autocompact ?? {};

  let icons = String(process.env.HEALTHLINE_ICONS ?? raw.icons ?? "auto") as IconMode | "auto";
  if (!(icons in ICONS)) icons = hasNerdFont() ? "nerd" : "unicode";

  let models = /claude|gemini/i;
  try {
    if (typeof ac.models === "string" && ac.models) models = new RegExp(ac.models, "i");
  } catch {
    // keep default on a bad pattern
  }

  return {
    icons: icons as IconMode,
    autocompact: {
      enabled: ac.enabled === true,
      threshold: Number.isSafeInteger(ac.threshold) && ac.threshold > 0 ? ac.threshold : 400_000,
      models,
    },
  };
}
