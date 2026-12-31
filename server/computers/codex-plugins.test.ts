import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { folder } from "../../testing/folder.ts";
import { codexPlugins, codexSkill, switchesIn } from "./codex-plugins.ts";
import { diskHere } from "./disk.ts";
import { installedPlugins, skillsIn } from "./skills.ts";

// What the files of Codex say about a plugin, in an invented home.

const table = '[plugins."bench@market"]';

function world(config?: string) {
  const home = folder("home");
  const root = folder("project");
  const write = (path: string, text: string) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  };
  const settings = join(home, ".codex");
  const version = join(settings, "plugins/cache/market/bench/1.0.0");
  const w = {
    ...{ home, root, settings, version },
    config: (text: string) => write(join(settings, "config.toml"), text),
    project: (text: string) => write(join(root, ".codex/config.toml"), text),
    file: (path: string, text = "") => write(join(version, path), text),
    async find(skill = "build") {
      const names = ["bench:" + skill];
      const [found] = await skillsIn(
        ...([diskHere, { home, provider: "codex", root }, names] as const),
      );
      return found;
    },
  };
  if (config !== undefined) w.config(config);
  return w;
}

// The skill is in the usual folder of the version.
function installed(config: string) {
  const w = world(config);
  w.file("skills/build/SKILL.md");
  return w;
}

test("A plugin of Codex is on with its table, also without a switch", async () => {
  for (const config of [
    `${table}\nenabled = true`,
    table,
    `${table}\n# enabled = false\nsource = "x"`,
    `  [ plugins . 'bench@market' ]  # mine\r\n  enabled=true # yes\r\n`,
    `[features]\nplugins = true\n${table}`,
  ])
    assert.equal(await installed(config).find(), "there", config);
});

test("A plugin of Codex is off with its switch, or with the one of all plugins", async () => {
  for (const config of [
    `${table}\nenabled = false`,
    `${table}\n"enabled" = false`,
    `[features]\nplugins = false\n\n${table}\nenabled = true`,
  ])
    assert.equal(await installed(config).find(), "off", config);
});

test("The project decides over the account", async () => {
  const w = installed(`${table}\nenabled = true`);
  w.project(`${table}\nenabled = false`);
  assert.equal(await w.find(), "off");
  w.config(`${table}\nenabled = false`);
  w.project(`${table}\nenabled = true`);
  assert.equal(await w.find(), "there");
  // Its table without a switch says nothing.
  w.project(table);
  assert.equal(await w.find(), "off");
  w.config(`[features]\nplugins = false\n${table}`);
  w.project("[features]\nplugins = true");
  assert.equal(await w.find(), "there");
});

test("A plugin of Codex without an entry is missing, also when its folder is still there", async () => {
  assert.equal(await world().find(), "missing");
  assert.equal(await world('model = "x"').find(), "missing");
  assert.equal(await installed('[plugins."other@market"]').find(), "missing");
  // The start of another name is not this one.
  assert.equal(
    await installed('[plugins."bench-two@market"]').find(),
    "missing",
  );
});

test("Nobody can tell for a plugin that Codex got from the account", async () => {
  const w = installed("");
  w.file("../.codex-remote-plugin-install.json", "{}");
  assert.equal(await w.find(), "unknown");
});

test("A plugin that is on needs its folder and the skill", async () => {
  const w = world(table);
  assert.equal(await w.find(), "missing");
  w.file("skills/other/SKILL.md");
  assert.equal(await w.find(), "noSkill");
  const about = ".codex-plugin/plugin.json";
  w.file(about, JSON.stringify({ skills: "./more/" }));
  assert.equal(await w.find(), "noSkill");
  w.file("more/build/SKILL.md");
  assert.equal(await w.find(), "there");
  w.file("one/plan/SKILL.md");
  assert.equal(await w.find("plan"), "noSkill");
  w.file(about, JSON.stringify({ skills: ["./one/plan"] }));
  assert.equal(await w.find("plan"), "there");
  w.file(about, "{");
  assert.equal(await w.find("plan"), "unknown");
  // One of its versions is enough.
  w.file("../2.0.0/skills/plan/SKILL.md");
  assert.equal(await w.find("plan"), "there");
});

test("A table inside the one of a plugin says nothing about its switch", async () => {
  const inside = `[plugins."bench@market".mcp_servers.docs]\nenabled = false`;
  assert.equal(await installed(`${table}\n${inside}`).find(), "there");
  assert.equal(await installed(inside).find(), "there");
  assert.equal(
    await installed(`${table}\nenabled = false\n${inside}`).find(),
    "off",
  );
  const list = `[[plugins."bench@market".hooks]]\nenabled = false`;
  assert.equal(await installed(`${table}\n${list}`).find(), "there");
});

test("A file of a project that is too long says nothing, and none takes long to read", async () => {
  const w = installed(table);
  w.project("# " + "a".repeat(512 * 1024));
  assert.equal(await w.find(), "unknown");
  w.project("# " + "a".repeat(1024));
  assert.equal(await w.find(), "there");
  const start = performance.now();
  for (const part of ['"a" ', "'a' ", 'x = ["a",\n', 'x = "\\"', "[", '"""a'])
    switchesIn("x = [" + part.repeat((400 * 1024) / part.length));
  // Each one took minutes when a quote copied the rest.
  assert.ok(performance.now() - start < 5000);
});

test("Another way to name the plugins is never a missing plugin", async () => {
  for (const config of [
    'plugins = { "bench@market" = { enabled = true } }',
    '"plugins" = {}',
    'plugins."bench@market".enabled = true',
    "[plugins]",
    `${table}\nenabled = "yes"`,
    `[[plugins]]\nname = "bench"`,
    "features = { plugins = false }",
    "features.plugins = false",
    "[features]\nplugins = 1",
    `[profiles.work.plugins."bench@market"]\nenabled = false`,
    `[plugins."bench@market"`,
  ]) {
    assert.equal(switchesIn(config), undefined, config);
    assert.equal(await installed(config).find(), "unknown", config);
  }
});

test("A text or a comment about plugins says nothing", () => {
  const config = [
    'note = """',
    '[plugins."bench@market"]',
    "enabled = false",
    'a quote \\""" and more',
    '"""',
    "other = '''",
    "plugins = 1",
    "'''",
    'about = "plugins = 1" # plugins = 2',
    "# [plugins.other]",
    "list = [ # plugins = 3",
    '  "plugins",',
    "]",
    table,
    "enabled = true",
  ].join("\n");
  assert.deepEqual(switchesIn(config), {
    plugins: new Map([["bench@market", true]]),
    all: undefined,
  });
});

test("A file that cannot be read is no answer", async (t) => {
  const w = installed(table);
  // A folder is there instead of the file.
  mkdirSync(join(w.root, ".codex/config.toml"), { recursive: true });
  await assert.rejects(w.find());
  if (process.getuid!()) {
    const other = installed(table);
    const closed = join(other.settings, "plugins/cache/market/bench");
    chmodSync(closed, 0);
    t.after(() => chmodSync(closed, 0o700));
    await assert.rejects(other.find(), { code: "EACCES" });
  }
});

test("A name with a path never leaves the folder of the plugins", async () => {
  const w = world('[plugins."../../away@market"]\n[plugins."bench@.."]');
  const plugins = await codexPlugins(diskHere, w.settings);
  assert.deepEqual(
    plugins!.map(({ versions }) => versions),
    [[], []],
  );
  const args = [diskHere, w.settings, plugins, "bench", "build"] as const;
  assert.equal(await codexSkill(...args), "missing");
});

test("The list of Claude Code has the skills of each folder that a plugin names", async () => {
  const home = folder("home");
  const at = join(home, "cache");
  const write = (path: string, value: unknown) => {
    mkdirSync(dirname(join(home, path)), { recursive: true });
    writeFileSync(join(home, path), JSON.stringify(value));
  };
  const id = "bench@market";
  write(".claude/plugins/installed_plugins.json", {
    plugins: { [id]: [{ installPath: at }] },
  });
  write(".claude/settings.json", { enabledPlugins: { [id]: true } });
  const about = "cache/.claude-plugin/plugin.json";
  write(about, { skills: ["./more", "./one/draw"] });
  for (const path of ["skills/plan", "more/build", "one/draw", "one/other"])
    write(`cache/${path}/SKILL.md`, "Do it.");
  const skills = async () =>
    (await installedPlugins(diskHere, home, "claude"))![0].skills;
  assert.deepEqual(await skills(), ["build", "draw", "plan"]);
  // The usual folder is still there when nobody can read what it says.
  write(about, { skills: 1 });
  assert.deepEqual(await skills(), ["plan"]);
});

test("The list has only the plugins that are on, with all their skills", async () => {
  const w = world(
    `${table}\n[plugins."gone@market"]\n[plugins."off@market"]\nenabled = false`,
  );
  w.file("skills/build/SKILL.md");
  w.file("skills/empty/README.md");
  w.file("../../off/1/skills/build/SKILL.md");
  w.file(".codex-plugin/plugin.json", JSON.stringify({ skills: "./more" }));
  w.file("more/plan/SKILL.md");
  assert.deepEqual(await installedPlugins(diskHere, w.home, "codex"), [
    { name: "bench", skills: ["build", "plan"] },
  ]);
  w.config("plugins = 1");
  assert.equal(await installedPlugins(diskHere, w.home, "codex"), undefined);
});
