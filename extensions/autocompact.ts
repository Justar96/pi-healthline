// Opt-in autocompact at a fixed token count (see lib/autocompact.ts).
// On every session start, brings settings.json in line with healthline.json:
// new matching models get an override, and overrides it wrote that no longer
// apply are removed. Pi applies settings.json on the next start or /reload.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { syncOverrides } from "../lib/autocompact.ts";
import { loadConfig } from "../lib/config.ts";

export default function (pi: ExtensionAPI) {
  pi.on("session_start", async (_event, ctx) => {
    try {
      const changed = syncOverrides(ctx, loadConfig());
      if (changed && ctx.hasUI) ctx.ui.notify(`healthline: updated autocompact for ${changed} model(s), /reload to apply`, "info");
    } catch (err) {
      if (ctx.hasUI) ctx.ui.notify(`healthline: couldn't update settings.json: ${err}`, "warning");
    }
  });
}
