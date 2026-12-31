import { basename, join } from "node:path";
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

const installed = z.object({
  plugins: z.record(
    z.string(),
    z.array(z.object({ installPath: z.string().startsWith("/") })),
  ),
});
const switches = z.object({
  enabledPlugins: z.record(z.string(), z.unknown()).default({}),
});
// What a plugin says about itself. It can name more folders of skills.
const manifest = z.object({
  skills: z
    .union([z.string().transform((path) => [path]), z.array(z.string())])
    .default([]),
  // Not read, because no use of Ducky needs it.
  commands: z.never().optional(),
});

const textIn = (disk: Disk, place: string) =>
  readText(disk, place).catch((error) => {
    if (isMissing(error)) return;
    throw error;
  });

// Whether one of these files is there. Rejects when nobody can tell.
async function hasOne(disk: Disk, files: string[]) {
  const found = await disk.infos(files, { follow: true });
  if (found.some((info) => !("code" in info))) return true;
  const unread = found.find((info) => !isMissing(info));
  if (unread) throw failure("code" in unread ? unread.code : "");
  return false;
}

// The plugins of Claude Code in this project, and if it loads each one. Undefined when Claude
// Code changed the format of its files.
async function pluginsIn(disk: Disk, settings: string, root: string) {
  const [list, ...files] = await Promise.all(
    [
      join(settings, "plugins/installed_plugins.json"),
      // A later file decides over an earlier one.
      join(settings, "settings.json"),
      join(root, ".claude/settings.json"),
      join(root, ".claude/settings.local.json"),
    ].map((place) => textIn(disk, place)),
  );
  if (list === undefined) return [];
  try {
    const { plugins } = installed.parse(JSON.parse(list));
    const states = Object.assign(
      {},
      ...files.map((text) =>
        text === undefined
          ? {}
          : switches.parse(JSON.parse(text)).enabledPlugins,
      ),
    ) as Record<string, unknown>;
    return Object.entries(plugins).map(([id, copies]) => ({
      id,
      // Claude Code does not load one that no file turns on.
      on: !!states[id],
      folders: copies.map((copy) => copy.installPath),
    }));
  } catch {
    return undefined;
  }
}

async function skillOfPlugin(
  disk: Disk,
  folder: string,
  name: string,
): Promise<FoundSkill> {
  const usual = [`skills/${name}/SKILL.md`, `commands/${name}.md`];
  if (
    await hasOne(
      disk,
      usual.map((file) => join(folder, file)),
    )
  )
    return "there";
  const text = await textIn(disk, join(folder, ".claude-plugin/plugin.json"));
  // Its marketplace can describe it instead, unless the whole plugin is gone.
  if (text === undefined)
    return (await hasOne(disk, [folder])) ? "unknown" : "missing";
  let named: string[];
  try {
    named = manifest.parse(JSON.parse(text)).skills;
  } catch {
    return "unknown";
  }
  // Each one has skills, or is a skill itself.
  const others = named.flatMap((path) => [
    join(folder, path, name, "SKILL.md"),
    ...(basename(path) === name ? [join(folder, path, "SKILL.md")] : []),
  ]);
  return others.length && (await hasOne(disk, others)) ? "there" : "missing";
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
  // Once for all of them, because each file is a question to the other computer.
  const plugins =
    provider === "claude" && names.some((name) => name.includes(":"))
      ? await pluginsIn(disk, settings, root)
      : undefined;
  return Promise.all(
    names.map(async (name): Promise<FoundSkill> => {
      const [plugin, own] = name.split(":");
      if (own !== undefined) {
        if (!plugins) return "unknown";
        const known = plugins.filter(({ id }) => id.startsWith(plugin + "@"));
        if (!known.length) return "missing";
        const folders = known.flatMap(({ folders, on }) => (on ? folders : []));
        if (!folders.length) return "off";
        const found = await Promise.all(
          folders.map((folder) => skillOfPlugin(disk, folder, own)),
        );
        return (
          (["there", "unknown"] as const).find((s) => found.includes(s)) ??
          "missing"
        );
      }
      const files = folders.map((folder) => join(folder, name, "SKILL.md"));
      return (await hasOne(disk, files)) ? "there" : "missing";
    }),
  );
}
