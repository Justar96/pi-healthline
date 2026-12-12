// /healthline: settings panel (TUI) and quick subcommands.
//
//   /healthline                       open the panel (live preview at the top)
//   /healthline show|hide <segment>   toggle a segment
//   /healthline icons <mode>          auto | nerd | unicode | ascii
//   /healthline bar <cells>           context bar width
//   /healthline autocompact on|off|<tokens, e.g. 400K>
//   /healthline models <regex>        models autocompact applies to
//   /healthline status                print the current config
//   /healthline reset                 back to defaults
//
// Display changes apply instantly. Autocompact changes rewrite settings.json
// and reload pi so they take effect right away.

import { type ExtensionAPI, type ExtensionCommandContext, getSettingsListTheme } from "@earendil-works/pi-coding-agent";
import { type AutocompleteItem, type SettingItem, SettingsList } from "@earendil-works/pi-tui";
import { syncOverrides } from "./autocompact.ts";
import { type Config, DEFAULTS, ICON_MODES, type IconSetting, parseTokens, SEGMENTS, type SegmentId } from "./config.ts";
import { fmt } from "./render.ts";

export interface CommandHost {
  getConfig(): Config;
  /** Persist + apply a new config (re-renders the statusline). */
  setConfig(config: Config): void;
  /** One rendered statusline at `width`, for the panel preview. */
  preview(width: number): string;
}

const SEGMENT_HELP: Record<SegmentId, string> = {
  folder: "Folder and git branch (hidden anyway when Omarchy shows them in the editor border)",
  model: "Model, thinking level, cliproxyapi fast/pause",
  context: "Context vs the auto-compaction threshold, with gradient bar",
  trend: "Estimated turns left until auto-compaction",
  timer: "cliproxyapi run timer",
  speed: "Tokens per second (live ~estimate while streaming)",
  cache: "Session cache hit rate",
  tokens: "Session input/output tokens",
  cost: "Session cost",
  statuses: "Statuses from other extensions",
};
const BAR_CHOICES = ["6", "8", "10", "12", "16"];
const THRESHOLD_CHOICES = [200_000, 300_000, 400_000, 500_000, 600_000, 800_000];
const MODEL_CHOICES = ["claude|gemini", "claude", "gemini", "claude|gemini|gpt", "."];
const SUBCOMMANDS = ["show", "hide", "icons", "bar", "autocompact", "models", "status", "reset"];

const withCurrent = (choices: string[], current: string) => (choices.includes(current) ? choices : [current, ...choices]);
const sameAutocompact = (a: Config, b: Config) => JSON.stringify(a.autocompact) === JSON.stringify(b.autocompact);

function summary(c: Config): string {
  const hidden = SEGMENTS.filter((s) => !c.segments[s]);
  const ac = c.autocompact.enabled ? `on at ${fmt(c.autocompact.threshold)} for /${c.autocompact.models}/i` : "off";
  return `healthline: icons ${c.icons}, bar ${c.barCells}, hidden: ${hidden.join(", ") || "none"}, autocompact ${ac}`;
}

async function applyAutocompact(ctx: ExtensionCommandContext, config: Config): Promise<void> {
  try {
    const changed = syncOverrides(ctx, config);
    if (!changed) return;
    ctx.ui.notify(`healthline: autocompact updated for ${changed} model(s), reloading`, "info");
    await ctx.reload();
  } catch (err) {
    ctx.ui.notify(`healthline: autocompact not applied (${err}); /reload to retry`, "warning");
  }
}

export function registerHealthlineCommand(pi: ExtensionAPI, host: CommandHost): void {
  pi.registerCommand("healthline", {
    description: "Configure the healthline statusline",
    getArgumentCompletions(prefix: string): AutocompleteItem[] | null {
      const parts = prefix.trimStart().split(/\s+/);
      let options: string[] = [];
      if (parts.length <= 1) options = SUBCOMMANDS;
      else if (parts[0] === "show" || parts[0] === "hide") options = [...SEGMENTS];
      else if (parts[0] === "icons") options = [...ICON_MODES];
      else if (parts[0] === "bar") options = BAR_CHOICES;
      else if (parts[0] === "autocompact") options = ["on", "off", ...THRESHOLD_CHOICES.map((n) => fmt(n))];
      else if (parts[0] === "models") options = MODEL_CHOICES;
      const last = parts[parts.length - 1] ?? "";
      const head = parts.slice(0, -1).join(" ");
      const items = options
        .filter((o) => o.startsWith(last))
        .map((o) => ({ value: head ? `${head} ${o}` : o, label: o }));
      return items.length ? items : null;
    },

    handler: async (args, ctx) => {
      const [sub, ...rest] = args.trim().split(/\s+/).filter(Boolean);
      const value = rest.join(" ");
      const before = host.getConfig();
      const next: Config = structuredClone(before);

      if (!sub) {
        if (ctx.mode !== "tui") return ctx.ui.notify(summary(before), "info");
        await openPanel(ctx, host);
        const after = host.getConfig();
        if (!sameAutocompact(before, after)) await applyAutocompact(ctx, after);
        return;
      }

      switch (sub) {
        case "status":
          return ctx.ui.notify(summary(before), "info");
        case "reset":
          host.setConfig(structuredClone(DEFAULTS));
          ctx.ui.notify("healthline: reset to defaults", "info");
          if (!sameAutocompact(before, DEFAULTS)) await applyAutocompact(ctx, DEFAULTS);
          return;
        case "show":
        case "hide":
          if (!(SEGMENTS as readonly string[]).includes(value)) {
            return ctx.ui.notify(`healthline: segment is one of ${SEGMENTS.join(", ")}`, "warning");
          }
          next.segments[value as SegmentId] = sub === "show";
          break;
        case "icons":
          if (!(ICON_MODES as readonly string[]).includes(value)) {
            return ctx.ui.notify(`healthline: icons is one of ${ICON_MODES.join(", ")}`, "warning");
          }
          next.icons = value as IconSetting;
          break;
        case "bar": {
          const n = Number(value);
          if (!Number.isInteger(n) || n < 3 || n > 30) return ctx.ui.notify("healthline: bar is 3-30 cells", "warning");
          next.barCells = n;
          break;
        }
        case "autocompact":
          if (value === "on" || value === "off") next.autocompact.enabled = value === "on";
          else {
            const tokens = parseTokens(value);
            if (!tokens) return ctx.ui.notify("healthline: autocompact on | off | <tokens, e.g. 400K>", "warning");
            next.autocompact.enabled = true;
            next.autocompact.threshold = tokens;
          }
          break;
        case "models":
          try {
            new RegExp(value, "i");
          } catch {
            return ctx.ui.notify(`healthline: invalid regex: ${value}`, "warning");
          }
          if (!value) return ctx.ui.notify("healthline: models <regex>", "warning");
          next.autocompact.models = value;
          break;
        default:
          return ctx.ui.notify(`healthline: unknown subcommand "${sub}" (${SUBCOMMANDS.join(", ")})`, "warning");
      }

      host.setConfig(next);
      ctx.ui.notify(summary(next), "info");
      if (!sameAutocompact(before, next)) await applyAutocompact(ctx, next);
    },
  });
}

async function openPanel(ctx: ExtensionCommandContext, host: CommandHost): Promise<void> {
  await ctx.ui.custom<void>((tui, theme, _kb, done) => {
    const c = host.getConfig();
    const onOff = (b: boolean) => (b ? "on" : "off");
    const items: SettingItem[] = [
      { id: "icons", label: "Icons", description: "auto picks Nerd Font when one is installed", currentValue: c.icons, values: [...ICON_MODES] },
      { id: "bar", label: "Context bar width", currentValue: String(c.barCells), values: withCurrent(BAR_CHOICES, String(c.barCells)) },
      ...SEGMENTS.map((s) => ({
        id: `seg:${s}`,
        label: `Show ${s}`,
        description: SEGMENT_HELP[s],
        currentValue: onOff(c.segments[s]),
        values: ["on", "off"],
      })),
      {
        id: "ac:enabled",
        label: "Autocompact at fixed size",
        description: "Writes per-model reserveTokens to settings.json; applied with a reload when you close this panel",
        currentValue: onOff(c.autocompact.enabled),
        values: ["on", "off"],
      },
      {
        id: "ac:threshold",
        label: "Compact at",
        currentValue: fmt(c.autocompact.threshold),
        values: withCurrent(
          THRESHOLD_CHOICES.map((n) => fmt(n)),
          fmt(c.autocompact.threshold),
        ),
      },
      {
        id: "ac:models",
        label: "Autocompact models",
        description: "Custom pattern: /healthline models <regex>",
        currentValue: c.autocompact.models,
        values: withCurrent(MODEL_CHOICES, c.autocompact.models),
      },
    ];

    const list = new SettingsList(
      items,
      Math.min(items.length, 18),
      getSettingsListTheme(),
      (id, value) => {
        const next = structuredClone(host.getConfig());
        if (id === "icons") next.icons = value as IconSetting;
        else if (id === "bar") next.barCells = Number(value);
        else if (id.startsWith("seg:")) next.segments[id.slice(4) as SegmentId] = value === "on";
        else if (id === "ac:enabled") next.autocompact.enabled = value === "on";
        else if (id === "ac:threshold") next.autocompact.threshold = parseTokens(value) ?? next.autocompact.threshold;
        else if (id === "ac:models") next.autocompact.models = value;
        host.setConfig(next);
      },
      () => done(undefined),
    );

    return {
      capturesViewportInput: list.capturesViewportInput,
      render(width: number) {
        return [
          theme.fg("accent", theme.bold("Healthline")),
          host.preview(width),
          theme.fg("borderMuted", "─".repeat(width)),
          ...list.render(width),
        ];
      },
      invalidate() {
        list.invalidate();
      },
      handleInput(data: string) {
        list.handleInput?.(data);
        tui.requestRender();
      },
    };
  });
}

