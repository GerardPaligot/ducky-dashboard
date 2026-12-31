import { basename, join } from "node:path";
import { z } from "zod";
import { type FoundSkill } from "../orchestrators/tools.ts";
import { type Disk, foldersIn, hasOne, textIn } from "./disk.ts";

// The plugins of Codex, from its files. Its own command can hang, and can miss a plugin that
// Codex loads. Node has no reader for TOML, so this reads only what says if a plugin is on, and
// says that it cannot tell when the file says it in another way.

const bare = /^[A-Za-z0-9_-]+/;
const quoted = /^"(?:[^"\\\n]|\\.)*"/;
const literal = /^'[^'\n]*'/;
const quotedHere = /"(?:[^"\\\n]|\\.)*"/y;
const literalHere = /'[^'\n]*'/y;

const partOf = (text: string) =>
  [bare, quoted, literal].map((form) => form.exec(text)?.[0]).find((p) => p);

function plainPart(part: string) {
  if (part.startsWith("'")) return part.slice(1, -1);
  if (!part.startsWith('"')) return part;
  try {
    return String(JSON.parse(part));
  } catch {
    // An escape that only TOML has. No plugin has such a name.
    return part;
  }
}

// The parts of a key with dots, and what follows it. Undefined for what is no key.
function keyIn(text: string) {
  const path: string[] = [];
  let rest = text.trimStart();
  for (;;) {
    const part = partOf(rest);
    if (!part) return;
    path.push(plainPart(part));
    rest = rest.slice(part.length).trimStart();
    if (!rest.startsWith(".")) return { path, rest };
    rest = rest.slice(1).trimStart();
  }
}

// Each table or value of the file, without its comments and without a long text. A value can
// have several lines.
function statementsIn(text: string) {
  const found: string[] = [];
  let now = "";
  let depth = 0;
  let isValue = false;
  const end = () => {
    if (now.trim()) found.push(now.trim());
    now = "";
    depth = 0;
    isValue = false;
  };
  for (let at = 0; at < text.length;) {
    const rest = text.slice(at, at + 3);
    const char = text[at];
    if (rest === '"""' || rest === "'''") {
      let close = text.indexOf(rest, at + 3);
      // A backslash keeps a quote in the text.
      while (rest === '"""' && close > 0 && isEscaped(text, close))
        close = text.indexOf(rest, close + 1);
      // A text can end with quotes of its own.
      while (close >= 0 && text[close + 3] === char) close += 1;
      now += '""';
      at = close < 0 ? text.length : close + 3;
      continue;
    }
    if (char === '"' || char === "'") {
      // From here, without a copy of the rest: a project can have a long file.
      const form = char === '"' ? quotedHere : literalHere;
      form.lastIndex = at;
      const line = text.indexOf("\n", at);
      const end = form.test(text)
        ? form.lastIndex
        : line < 0
          ? text.length
          : line;
      now += text.slice(at, end);
      at = end;
      continue;
    }
    if (char === "#") {
      const close = text.indexOf("\n", at);
      at = close < 0 ? text.length : close;
      continue;
    }
    if (char === "\n") {
      // Only a value goes on. The brackets of a table end on its line.
      if (depth > 0 && isValue) now += " ";
      else end();
    } else {
      if ("[{".includes(char)) depth += 1;
      if ("]}".includes(char)) depth -= 1;
      if (char === "=") isValue = true;
      now += char;
    }
    at += 1;
  }
  end();
  return found;
}

function isEscaped(text: string, at: number) {
  let count = 0;
  while (text[at - 1 - count] === "\\") count += 1;
  return count % 2 === 1;
}

// Whether a value has this key in a table of its own.
const namesPlugins = (value: string) =>
  /(?<![\w-])(?:plugins|"plugins"|'plugins')\s*[.=]/.test(
    // A text is no key. One without an end goes to the end, so that nothing is read twice.
    value.replace(
      /(?:"(?:[^"\\]|\\.)*(?:"|$)|'[^']*(?:'|$))(\s*[.=])?/g,
      (whole, key?: string) => (key ? whole : '""'),
    ),
  );

type Switches = {
  // By the ID of the plugin, such as "name@market". Undefined when its table does not say it.
  plugins: Map<string, boolean | undefined>;
  // The switch of all of them.
  all?: boolean;
};

const onOff = new Map([
  ["true", true],
  ["false", false],
]);

// Undefined when the file names the plugins in a way that this does not know.
export function switchesIn(text: string): Switches | undefined {
  const plugins: Switches["plugins"] = new Map();
  let all: boolean | undefined;
  let table: string[] = [];
  for (const line of statementsIn(text.replaceAll("\r\n", "\n"))) {
    if (line.startsWith("[")) {
      const isList = line.startsWith("[[");
      const header = keyIn(line.slice(isList ? 2 : 1));
      if (!header) {
        if (/plugins/.test(line)) return;
        table = [];
        continue;
      }
      table = header.path;
      const closes = header.rest === (isList ? "]]" : "]");
      if (!table.includes("plugins") && closes) continue;
      const [first, id] = table;
      // A table in the one of a plugin has other settings of it, such as its MCP servers.
      const isInside = table.length > 2;
      if (first !== "plugins" || !id || !closes || (isList && !isInside))
        return;
      if (!plugins.has(id)) plugins.set(id, undefined);
      continue;
    }
    const key = keyIn(line);
    if (!key?.rest.startsWith("=")) {
      if (/plugins/.test(line)) return;
      continue;
    }
    const value = key.rest.slice(1).trim();
    const path = key.path.join(".");
    if (table[0] === "plugins" && table.length > 2) continue;
    if (table[0] === "plugins" && path === "enabled") {
      if (!onOff.has(value)) return;
      plugins.set(table[1], onOff.get(value));
    } else if (table.join(".") === "features" && path === "plugins") {
      if (!onOff.has(value)) return;
      all = onOff.get(value);
    } else if (key.path.includes("plugins") || namesPlugins(value)) return;
  }
  return { plugins, all };
}

const manifest = z.object({
  skills: z
    .union([z.string().transform((path) => [path]), z.array(z.string())])
    .default([]),
});

const cacheIn = (settings: string) => join(settings, "plugins/cache");

// A longer file of settings says nothing that Ducky can tell.
const longest = 512 * 1024;

// An account got it from a place that has its own switch, which no file says.
const fromAccount = ".codex-remote-plugin-install.json";

export type CodexPlugin = { id: string; on: boolean; versions: string[] };

// The plugins that the files name. The project decides over the account. Undefined when nobody
// can tell, and rejects when a file cannot be read.
export async function codexPlugins(
  disk: Disk,
  settings: string,
  root?: string,
): Promise<CodexPlugin[] | undefined> {
  const texts = await Promise.all(
    [settings, ...(root ? [join(root, ".codex")] : [])].map((folder) =>
      textIn(disk, join(folder, "config.toml"), { limit: longest + 1 }),
    ),
  );
  // Whoever writes in the project can make this file long.
  if (texts.some((text) => text && Buffer.byteLength(text) > longest)) return;
  const files = texts.map((text) => switchesIn(text ?? ""));
  const known = files.filter((file) => file !== undefined);
  if (known.length < files.length) return;
  const all = known.findLast((file) => file.all !== undefined)?.all ?? true;
  const ids = new Set(known.flatMap(({ plugins }) => [...plugins.keys()]));
  return Promise.all(
    [...ids].map(async (id) => {
      const at = id.lastIndexOf("@");
      const [name, market] = [id.slice(0, at), id.slice(at + 1)];
      const said = known.findLast((f) => f.plugins.get(id) !== undefined);
      return {
        id,
        on: all && (said?.plugins.get(id) ?? true),
        versions:
          at > 0 && isFolderName(name) && isFolderName(market)
            ? await versionsIn(disk, join(cacheIn(settings), market, name))
            : [],
      };
    }),
  );
}

const versionsIn = async (disk: Disk, plugin: string) =>
  (await foldersIn(disk, plugin)).map((version) => join(plugin, version));

const isFolderName = (name: string) =>
  !!name && !name.includes("/") && !["..", "."].includes(name);

// The folders with skills that this version names, beside the usual one. Undefined when nobody
// can read what it says about itself.
export async function namedFolders(disk: Disk, version: string) {
  const text = await textIn(disk, join(version, ".codex-plugin/plugin.json"));
  if (text === undefined) return [];
  try {
    const { skills } = manifest.parse(JSON.parse(text));
    return skills.map((path) => join(version, path));
  } catch {
    return;
  }
}

async function skillOfVersion(
  disk: Disk,
  version: string,
  skill: string,
): Promise<FoundSkill> {
  if (await hasOne(disk, [join(version, "skills", skill, "SKILL.md")]))
    return "there";
  const named = await namedFolders(disk, version);
  if (!named) return "unknown";
  const files = named.flatMap((folder) => [
    join(folder, skill, "SKILL.md"),
    // It can be the folder of one skill.
    ...(basename(folder) === skill ? [join(folder, "SKILL.md")] : []),
  ]);
  return files.length && (await hasOne(disk, files)) ? "there" : "noSkill";
}

// Whether Codex has this skill of this plugin.
export async function codexSkill(
  disk: Disk,
  settings: string,
  plugins: CodexPlugin[] | undefined,
  plugin: string,
  skill: string,
): Promise<FoundSkill> {
  if (!plugins) return "unknown";
  const known = plugins.filter(({ id }) => id.startsWith(plugin + "@"));
  if (!known.length) {
    const markets = await foldersIn(disk, cacheIn(settings));
    const marks = markets.map((market) =>
      join(cacheIn(settings), market, plugin, fromAccount),
    );
    return marks.length && (await hasOne(disk, marks)) ? "unknown" : "missing";
  }
  const on = known.filter((p) => p.on);
  if (!on.length) return "off";
  const found = await Promise.all(
    on
      .flatMap(({ versions }) => versions)
      .map((version) => skillOfVersion(disk, version, skill)),
  );
  return bestOf(found);
}

// What several copies of a plugin say together.
export const bestOf = (found: FoundSkill[]): FoundSkill =>
  (["there", "unknown", "noSkill"] as const).find((s) => found.includes(s)) ??
  "missing";
