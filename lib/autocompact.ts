// Keep per-model compaction overrides in settings.json in line with the config.
//
// Pi compacts when free context drops below `reserveTokens`, i.e. at
// `contextWindow - reserveTokens`, and overrides are keyed by exact
// `provider/modelId`. For every available model matching the pattern whose
// window is larger than the threshold, this sets
// `reserveTokens = contextWindow - threshold`.
//
// Keys it writes are remembered in healthline.state.json, so turning
// autocompact off, or narrowing the pattern, removes exactly those overrides
// again and leaves any the user wrote alone.

import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AGENT_DIR, type Config, modelPattern } from "./config.ts";

const SETTINGS_PATH = join(AGENT_DIR, "settings.json");
const STATE_PATH = join(AGENT_DIR, "healthline.state.json");

function readJson(path: string): Record<string, any> {
  try {
    return JSON.parse(readFileSync(path, "utf8")) ?? {};
  } catch {
    return {};
  }
}

function writeJson(path: string, value: unknown): void {
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(tmp, path);
}

/** Returns how many overrides were added, changed or removed. */
export function syncOverrides(ctx: Pick<ExtensionContext, "modelRegistry">, config: Config): number {
  const { enabled, threshold } = config.autocompact;
  const pattern = modelPattern(config);

  const desired = new Map<string, number>();
  if (enabled) {
    for (const m of ctx.modelRegistry.getAvailable()) {
      if (pattern.test(m.id) && (m.contextWindow ?? 0) > threshold) desired.set(`${m.provider}/${m.id}`, m.contextWindow - threshold);
    }
  }

  const state = readJson(STATE_PATH);
  const managed = new Set<string>(Array.isArray(state.managed) ? state.managed : []);
  const settings = readJson(SETTINGS_PATH);
  const overrides: Record<string, Record<string, unknown>> = settings.compaction?.modelOverrides ?? {};

  let changed = 0;
  for (const [key, reserve] of desired) {
    if (overrides[key]?.reserveTokens === reserve) continue;
    overrides[key] = { ...overrides[key], reserveTokens: reserve };
    changed++;
  }
  for (const key of managed) {
    if (desired.has(key) || overrides[key]?.reserveTokens === undefined) continue;
    delete overrides[key].reserveTokens;
    if (!Object.keys(overrides[key]).length) delete overrides[key];
    changed++;
  }

  if (changed) {
    if (Object.keys(overrides).length) {
      settings.compaction = { ...settings.compaction, modelOverrides: overrides };
    } else if (settings.compaction) {
      delete settings.compaction.modelOverrides;
      if (!Object.keys(settings.compaction).length) delete settings.compaction;
    }
    writeJson(SETTINGS_PATH, settings);
  }

  const nextManaged = [...desired.keys()].sort();
  if (JSON.stringify(nextManaged) !== JSON.stringify([...managed].sort())) writeJson(STATE_PATH, { managed: nextManaged });
  return changed;
}
