import { join } from "node:path";
import { type Provider } from "../../shared/schema/tools.ts";
import { type FoundSkill } from "../orchestrators/tools.ts";
import { type Disk, failure, isMissing, readText } from "./disk.ts";

// The skills of an agent tool in the folders of a computer, for an orchestrator that has no
// command to list them.

// The usual folder of the settings of each tool that has skills, in the home of the account.
const usual = new Map<Provider, string>([
  ["claude", ".claude"],
  ["codex", ".codex"],
]);

export const hasSkills = (provider: Provider) => usual.has(provider);

async function pluginsIn(disk: Disk, folder: string): Promise<string[]> {
  try {
    const text = await readText(
      disk,
      join(folder, "plugins/installed_plugins.json"),
    );
    const { plugins } = JSON.parse(text) as { plugins?: object };
    if (!plugins) throw Error("Claude Code changed the list of its plugins.");
    return Object.keys(plugins);
  } catch (error) {
    if (isMissing(error)) return [];
    throw error;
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
        const plugins = await pluginsIn(disk, settings);
        return plugins.some((key) => key.startsWith(plugin + "@"))
          ? "there"
          : "missing";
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
