import { basename, join } from "node:path";
import { z } from "zod";
import { type Provider } from "../../shared/schema/tools.ts";
import { type FoundSkill } from "../orchestrators/tools.ts";
import {
  bestOf,
  codexPlugins,
  codexSkill,
  namedFolders,
} from "./codex-plugins.ts";
import { type Disk, entriesIn, foldersIn, hasOne, textIn } from "./disk.ts";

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

// The plugins of Claude Code in this project, and if it loads each one. Undefined when Claude
// Code changed the format of its files.
async function pluginsIn(disk: Disk, settings: string, root?: string) {
  const [list, ...files] = await Promise.all(
    [
      join(settings, "plugins/installed_plugins.json"),
      // A later file decides over an earlier one.
      join(settings, "settings.json"),
      ...(root
        ? ["settings.json", "settings.local.json"].map((name) =>
            join(root, ".claude", name),
          )
        : []),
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
  return others.length && (await hasOne(disk, others)) ? "there" : "noSkill";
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
  const isAsked = names.some((name) => name.includes(":"));
  const plugins =
    isAsked && provider === "claude"
      ? await pluginsIn(disk, settings, root)
      : undefined;
  const ofCodex =
    isAsked && provider === "codex"
      ? await codexPlugins(disk, settings, root)
      : undefined;
  return Promise.all(
    names.map(async (name): Promise<FoundSkill> => {
      const [plugin, own] = name.split(":");
      if (own !== undefined) {
        if (provider === "codex")
          return codexSkill(disk, settings, ofCodex, plugin, own);
        if (!plugins) return "unknown";
        const known = plugins.filter(({ id }) => id.startsWith(plugin + "@"));
        if (!known.length) return "missing";
        const folders = known.flatMap(({ folders, on }) => (on ? folders : []));
        if (!folders.length) return "off";
        const found = await Promise.all(
          folders.map((folder) => skillOfPlugin(disk, folder, own)),
        );
        return bestOf(found);
      }
      const files = folders.map((folder) => join(folder, name, "SKILL.md"));
      return (await hasOne(disk, files)) ? "there" : "missing";
    }),
  );
}

// The names of the skills in these folders of skills.
async function skillsUnder(disk: Disk, folders: string[]) {
  const lists = await Promise.all(
    folders.map(async (folder) => {
      const names = await foldersIn(disk, folder);
      const found = await disk.infos(
        names.map((name) => join(folder, name, "SKILL.md")),
        { follow: true },
      );
      return names.filter((_, i) => !("code" in found[i]));
    }),
  );
  return lists.flat();
}

// The folders that a plugin of Claude Code names. Each one has skills, or is a skill itself.
// Undefined when nobody can read what it says about itself.
async function namedIn(disk: Disk, folder: string) {
  const text = await textIn(disk, join(folder, ".claude-plugin/plugin.json"));
  if (text === undefined) return [];
  try {
    const { skills } = manifest.parse(JSON.parse(text));
    return skills.map((path) => join(folder, path));
  } catch {
    return undefined;
  }
}

// Those of these folders that are a skill.
async function themselves(disk: Disk, folders: string[]) {
  const found = await disk.infos(
    folders.map((folder) => join(folder, "SKILL.md")),
    { follow: true },
  );
  return folders
    .filter((_, i) => !("code" in found[i]))
    .map((f) => basename(f));
}

export type InstalledPlugin = { name: string; skills: string[] };

// The plugins that are on for the usual account, whatever a project says, each with its skills.
// Undefined when nobody can tell.
export async function installedPlugins(
  disk: Disk,
  home: string,
  provider: "claude" | "codex",
): Promise<InstalledPlugin[] | undefined> {
  const settings = join(home, usual.get(provider)!);
  const found =
    provider === "claude"
      ? await pluginsIn(disk, settings)
      : (await codexPlugins(disk, settings))?.map(({ id, on, versions }) => ({
          ...{ id, on, folders: versions },
        }));
  if (!found) return;
  const all = await Promise.all(
    found
      .filter(({ folders, on }) => on && folders.length)
      .map(async ({ folders, id }) => {
        const namesOf = provider === "codex" ? namedFolders : namedIn;
        const named = (
          await Promise.all(folders.map((folder) => namesOf(disk, folder)))
        ).flatMap((list) => list ?? []);
        const skills = [
          ...(await skillsUnder(disk, [
            ...folders.map((folder) => join(folder, "skills")),
            ...named,
          ])),
          ...(await themselves(disk, named)),
        ];
        const commands =
          provider === "claude"
            ? await Promise.all(
                folders.map((folder) =>
                  entriesIn(disk, join(folder, "commands")),
                ),
              )
            : [];
        return {
          name: id.slice(0, Math.max(id.lastIndexOf("@"), 0)) || id,
          skills: [
            ...skills,
            ...commands
              .flat()
              .filter(({ name }) => name.endsWith(".md"))
              .map(({ name }) => name.slice(0, -".md".length)),
          ],
        };
      }),
  );
  const names = [...new Set(all.map(({ name }) => name))].sort();
  return names.map((name) => ({
    name,
    skills: [
      ...new Set(all.flatMap((p) => (p.name === name ? p.skills : []))),
    ].sort(),
  }));
}
