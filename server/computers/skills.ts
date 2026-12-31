import { join } from "node:path";
import { z } from "zod";
import { type Provider } from "../../shared/schema/tools.ts";
import { type FoundSkill } from "../orchestrators/tools.ts";
import { type Disk, failure, isMissing, readText } from "./disk.ts";

// The skills of an agent tool in the folders of a computer. No orchestrator lists those of
// another computer.

// The usual folder of the settings of each tool that has skills, in the home of the account.
const usual = new Map<Provider, string>([
  ["claude", ".claude"],
  ["codex", ".codex"],
]);

const hasSkills = (provider: Provider) => usual.has(provider);

const installed = z.object({ plugins: z.record(z.string(), z.unknown()) });
const switches = z.object({
  enabledPlugins: z.record(z.string(), z.unknown()).default({}),
});

const textIn = (disk: Disk, place: string) =>
  readText(disk, place).catch((error) => {
    if (isMissing(error)) return;
    throw error;
  });

// Whether Claude Code loads this plugin in this project.
async function pluginIn(
  disk: Disk,
  settings: string,
  root: string,
  name: string,
): Promise<FoundSkill> {
  const [list, ...files] = await Promise.all(
    [
      join(settings, "plugins/installed_plugins.json"),
      // A later file decides over an earlier one.
      join(settings, "settings.json"),
      join(root, ".claude/settings.json"),
      join(root, ".claude/settings.local.json"),
    ].map((place) => textIn(disk, place)),
  );
  if (list === undefined) return "missing";
  try {
    const ids = Object.keys(installed.parse(JSON.parse(list)).plugins).filter(
      (id) => id.startsWith(name + "@"),
    );
    if (!ids.length) return "missing";
    const states = Object.assign(
      {},
      ...files.map((text) =>
        text === undefined
          ? {}
          : switches.parse(JSON.parse(text)).enabledPlugins,
      ),
    ) as Record<string, unknown>;
    // Claude Code does not load one that no file turns on.
    return ids.some((id) => states[id]) ? "there" : "off";
  } catch {
    // The file was read, but Claude Code changed its format.
    return "unknown";
  }
}

// Rejects when a folder cannot be read, because a skill is then not missing.
export async function skillsIn(
  disk: Disk,
  {
    home,
    provider,
    root,
    settings = join(home, usual.get(provider) ?? ""),
  }: {
    // Of the account there.
    home: string;
    provider: Provider;
    // The folder of the project.
    root: string;
    // The folder of the settings of this provider, when it is not the usual one.
    settings?: string;
  },
  names: string[],
): Promise<FoundSkill[]> {
  if (!hasSkills(provider)) return names.map(() => "unknown");
  const folders = [
    join(settings, "skills"),
    join(home, ".agents/skills"),
    ...[".claude/skills", ".agents/skills"].map((path) => join(root, path)),
  ];
  return Promise.all(
    names.map(async (name): Promise<FoundSkill> => {
      const [plugin, own] = name.split(":");
      if (own !== undefined) {
        if (provider !== "claude") return "unknown";
        return pluginIn(disk, settings, root, plugin);
      }
      const found = await disk.infos(
        folders.map((folder) => join(folder, name, "SKILL.md")),
        { follow: true },
      );
      if (found.some((info) => !("code" in info))) return "there";
      const unread = found.find((info) => !isMissing(info));
      if (unread) throw failure("code" in unread ? unread.code : "");
      return "missing";
    }),
  );
}
