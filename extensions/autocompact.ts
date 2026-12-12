// Opt-in: auto-compact matching models at a fixed token count.
//
// Pi compacts when free context drops below `reserveTokens`, i.e. at
// `contextWindow - reserveTokens`, and per-model overrides are keyed by exact
// `provider/modelId`. When enabled in healthline.json, every session start
// writes `compaction.modelOverrides[key].reserveTokens = contextWindow -
// threshold` into settings.json for each available model whose id matches
// `autocompact.models` and whose window is larger than the threshold. New
// models are picked up automatically; pi applies the file on the next start or
// /reload. Disabled (the default), it never touches settings.json.

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AGENT_DIR, loadConfig } from "../lib/config.ts";

const SETTINGS = join(AGENT_DIR, "settings.json");

function sync(ctx: ExtensionContext): number {
  const { autocompact } = loadConfig();
  if (!autocompact.enabled) return 0;

  const models = ctx.modelRegistry
    .getAvailable()
    .filter((m) => autocompact.models.test(m.id) && (m.contextWindow ?? 0) > autocompact.threshold);
  if (!models.length) return 0;

  const settings = JSON.parse(readFileSync(SETTINGS, "utf8"));
  settings.compaction ??= {};
  const overrides = (settings.compaction.modelOverrides ??= {});

  let changed = 0;
  for (const m of models) {
    const key = `${m.provider}/${m.id}`;
    const reserve = m.contextWindow - autocompact.threshold;
    if (overrides[key]?.reserveTokens === reserve) continue;
    overrides[key] = { ...overrides[key], reserveTokens: reserve };
    changed++;
  }
  if (!changed) return 0;

  const tmp = `${SETTINGS}.tmp-${process.pid}`;
  writeFileSync(tmp, `${JSON.stringify(settings, null, 2)}\n`);
  renameSync(tmp, SETTINGS);
  return changed;
}

export default function (pi: ExtensionAPI) {
  pi.on("session_start", async (_event, ctx) => {
    try {
      const changed = sync(ctx);
      if (changed && ctx.hasUI) ctx.ui.notify(`healthline: updated autocompact threshold for ${changed} model(s), /reload to apply`, "info");
    } catch (err) {
      if (ctx.hasUI) ctx.ui.notify(`healthline: couldn't update settings.json: ${err}`, "warning");
    }
  });
}
