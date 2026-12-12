// Render docs/screenshot.png from real statusline output.
//
//   bun scripts/screenshot.ts [theme.json]
//
// Draws sample sessions through lib/render.ts with a pi theme (default: the
// active ~/.pi/agent/themes/*.json, else pi's dark theme), converts the ANSI
// to HTML and screenshots it with headless Chromium. Needs a Nerd Font
// installed (JetBrainsMono Nerd Font by default, FONT env to override) and
// pi's packages resolvable from node_modules.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { type Config, DEFAULTS, ICONS } from "../lib/config.ts";
import { renderLine, type Stats } from "../lib/render.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "docs", "screenshot.png");
const FONT = process.env.FONT ?? "JetBrainsMono Nerd Font";
const WIDTH = 132;

function pickTheme(): string {
  if (process.argv[2]) return process.argv[2];
  const dir = join(homedir(), ".pi", "agent", "themes");
  const found = existsSync(dir) ? readdirSync(dir).find((f) => f.endsWith(".json")) : undefined;
  if (found) return join(dir, found);
  throw new Error("pass a theme JSON path");
}

// loadThemeFromPath isn't in the package exports; load it from next to the entry point.
const piEntry = fileURLToPath(import.meta.resolve("@earendil-works/pi-coding-agent"));
const { loadThemeFromPath } = (await import(join(dirname(piEntry), "modes/interactive/theme/theme.js"))) as {
  loadThemeFromPath(path: string, mode: "truecolor"): Theme;
};
const theme = loadThemeFromPath(pickTheme(), "truecolor");
const config: Config = structuredClone(DEFAULTS);
const model = { id: "claude-opus-5-5", reasoning: true };

const scenes: { caption: string; stats: Stats; width?: number; icons?: keyof typeof ICONS }[] = [
  {
    caption: "fresh session, reply streaming",
    stats: {
      model, thinking: "medium", working: true, tier: "priority",
      context: { tokens: 58_000, limit: 400_000 }, turnsLeft: 41, elapsed: "12s",
      speed: { tps: 92, live: true }, cacheHit: 94, input: 21_000, output: 3_900, cost: 0.18,
    },
  },
  {
    caption: "filling up",
    stats: {
      model, thinking: "high",
      context: { tokens: 251_000, limit: 400_000 }, turnsLeft: 6, elapsed: "4m 31s",
      speed: { tps: 38, live: false }, cacheHit: 71, input: 186_000, output: 41_000, cost: 2.41,
    },
  },
  {
    caption: "about to compact",
    stats: {
      model, thinking: "xhigh", paused: true,
      context: { tokens: 371_000, limit: 400_000 }, turnsLeft: 1, elapsed: "18m 02s",
      speed: { tps: 13, live: false }, cacheHit: 36, input: 512_000, output: 96_000, cost: 6.84,
    },
  },
  {
    caption: "narrow terminal: low-priority segments drop first",
    width: 64,
    stats: {
      model, thinking: "high",
      context: { tokens: 251_000, limit: 400_000 }, turnsLeft: 6, elapsed: "4m 31s",
      speed: { tps: 38, live: false }, cacheHit: 71, input: 186_000, output: 41_000, cost: 2.41,
    },
  },
  {
    caption: "icons: unicode (no Nerd Font)",
    icons: "unicode",
    stats: {
      model, thinking: "low", folder: "~/Projects/app", branch: "main",
      context: { tokens: 120_000, limit: 400_000 }, turnsLeft: 18,
      speed: { tps: 71, live: false }, cacheHit: 88, input: 40_000, output: 9_100, cost: 0.62,
    },
  },
];

// ── ANSI → HTML ─────────────────────────────────────────────────────────────
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
function ansiToHtml(input: string): string {
  let fg: string | undefined;
  let bold = false;
  let faint = false;
  let html = "";
  for (const part of input.split(/(\x1b\[[0-9;]*m)/)) {
    const m = part.match(/^\x1b\[([0-9;]*)m$/);
    if (!m) {
      if (!part) continue;
      const style = [fg && `color:${fg}`, bold && "font-weight:700", faint && "opacity:.6"].filter(Boolean).join(";");
      html += style ? `<span style="${style}">${esc(part)}</span>` : esc(part);
      continue;
    }
    const codes = (m[1] || "0").split(";").map(Number);
    for (let i = 0; i < codes.length; i++) {
      const c = codes[i];
      if (c === 0) [fg, bold, faint] = [undefined, false, false];
      else if (c === 1) bold = true;
      else if (c === 2) faint = true;
      else if (c === 22) [bold, faint] = [false, false];
      else if (c === 39) fg = undefined;
      else if (c === 38 && codes[i + 1] === 2) {
        fg = `rgb(${codes[i + 2]},${codes[i + 3]},${codes[i + 4]})`;
        i += 4;
      } else if (c === 38 && codes[i + 1] === 5) i += 2;
    }
  }
  return html;
}

const hex = (c: { kind: string; r?: number; g?: number; b?: number }) => (c.kind === "rgb" ? `rgb(${c.r},${c.g},${c.b})` : undefined);
const bg = hex(theme.colors.userMessageBg as never) ?? "#1e1e2e";
const text = hex(theme.colors.text as never) ?? "#ddd";
const muted = hex(theme.colors.dim as never) ?? "#888";
const border = hex(theme.colors.borderMuted as never) ?? "#444";

const rows = scenes
  .map(({ caption, stats, width, icons }) => {
    const line = renderLine(stats, theme, config, ICONS[icons ?? "nerd"], width ?? WIDTH);
    return `<div class="cap">${esc(caption)}</div><div class="line" style="width:${width ?? WIDTH}ch">${ansiToHtml(line)}</div>`;
  })
  .join("\n");

const html = `<!doctype html><meta charset="utf-8"><style>
  html,body{margin:0;background:${bg}}
  .card{display:inline-block;padding:22px 28px 26px;background:${bg};color:${text};font:15px/1.5 "${FONT}",monospace}
  .cap{font:12px/1.4 system-ui,sans-serif;color:${muted};margin:14px 0 4px;letter-spacing:.02em}
  .cap:first-child{margin-top:0}
  .line{white-space:pre;border-top:1px solid ${border};padding-top:6px}
</style><div class="card" id="card">${rows}</div>`;

const tmp = join(tmpdir(), `healthline-shot-${process.pid}`);
mkdirSync(tmp, { recursive: true });
writeFileSync(join(tmp, "index.html"), html);
mkdirSync(dirname(OUT), { recursive: true });

const browser = ["chromium", "google-chrome-stable", "google-chrome"].find((b) => {
  try {
    execFileSync("which", [b], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
});
if (!browser) throw new Error("needs chromium or google-chrome");

const raw = join(tmp, "raw.png");
execFileSync(browser, [
  "--headless=new", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=2",
  "--window-size=1400,620", `--screenshot=${raw}`, `file://${join(tmp, "index.html")}`,
], { stdio: "ignore" });
// Crop to the card (trim the page background) and keep a margin.
execFileSync("magick", [raw, "-trim", "+repage", "-bordercolor", bg, "-border", "28", OUT]);
console.log(`wrote ${OUT}`);
