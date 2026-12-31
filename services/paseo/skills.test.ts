import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { pretend } from "../../server/computers/pretend.fixture.ts";
import { type Orchestrator } from "../../server/orchestrators/index.ts";
import { onComputer } from "../../server/orchestrators/together.ts";
import { type Provider } from "../../shared/schema/tools.ts";
import { folder } from "../../testing/folder.ts";
import { createPaseo, paseoOn } from "./server.ts";

// Where Paseo says that an account keeps its plugins, on this computer and on another one.

const names = new Map([
  ["claude", "Claude Code"],
  ["claude-work", "Claude Code"],
  ["codex", "Codex"],
  ["codex-work", "Codex"],
]);

// `homes` is the folder that the diagnostic of each account names.
function paseo(homes: Record<string, string>) {
  const state = { fails: false };
  const run = async (args: string[]) => {
    if (args[1] === "ls")
      return [...names.keys()].map((provider) => ({
        ...{ provider, label: "My " + provider },
        ...{ status: "available", enabled: "Enabled" },
      }));
    if (state.fails) throw Error("The diagnostic failed");
    const provider = args[2];
    const at = homes[provider];
    const place = at ? `,\n  "configDirectory": "${at}"` : "";
    const diagnostic = `${names.get(provider)}\n  Auth: {\n  "loggedIn": true${place}\n}`;
    return { provider, diagnostic };
  };
  return { run, state };
}

type World = {
  home: string;
  root: string;
  tool: Orchestrator;
  state: { fails: boolean };
  write(path: string, value: unknown): void;
};

const written = (path: string, value: unknown) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    typeof value === "string" ? value : JSON.stringify(value),
  );
};

function here(t: TestContext): World {
  const home = folder("home");
  const { HOME, PASEO_HOST } = process.env;
  process.env.HOME = home;
  delete process.env.PASEO_HOST;
  t.after(() => {
    for (const [name, value] of Object.entries({ HOME, PASEO_HOST }))
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
  });
  const { run, state } = paseo({ "claude-work": join(home, "work") });
  const tool = createPaseo(run, join(home, ".paseo"));
  return { home, root: folder("project"), state, tool, write: written };
}

function there(): World {
  const far = pretend();
  const home = "/account";
  const { run, state } = paseo({ "claude-work": home + "/work" });
  far.programs.paseo = ({ argv }) =>
    argv[1] === "daemon"
      ? { serverId: "server-1", home: "~/.paseo" }
      : run(argv.slice(1));
  return {
    ...{ home, root: far.computer + ":/srv/app", state },
    tool: onComputer(paseoOn(far.link), far.computer),
    write: (path, value) => written(far.path(path), value),
  };
}

// Claude Code has the plugin in this folder of settings.
function install({ write }: World, settings: string) {
  const at = settings + "/cache/bench";
  write(at + "/skills/build/SKILL.md", "Do it.");
  write(settings + "/plugins/installed_plugins.json", {
    plugins: { "bench@market": [{ installPath: at }] },
  });
  write(settings + "/settings.json", {
    enabledPlugins: { "bench@market": true },
  });
}

async function find(
  { root, tool }: World,
  provider: Provider = "claude",
  account?: string,
) {
  const [found] = await tool.skills!({
    ...{ provider, account, root, names: ["bench:build"] },
  });
  return found;
}

for (const [where, start] of [
  ["this computer", here],
  ["another computer", there],
] as const) {
  test(`Each account of Paseo on ${where} has its own plugins`, async (t) => {
    const w = start(t);
    // Its folder is the one that Paseo names, and not the usual one.
    w.write(w.home + "/.claude/settings.json", {});
    w.write(w.home + "/work/settings.json", {});
    assert.equal(await find(w), "missing");
    install(w, w.home + "/.claude");
    assert.equal(await find(w), "there");
    assert.equal(await find(w, "claude", "claude-work"), "missing");
    install(w, w.home + "/work");
    assert.equal(await find(w, "claude", "claude-work"), "there");
  });

  test(`Paseo on ${where} knows only the usual folder of Codex`, async (t) => {
    const w = start(t);
    const settings = w.home + "/.codex";
    assert.equal(await find(w, "codex"), "missing");
    w.write(settings + "/config.toml", '[plugins."bench@market"]');
    w.write(
      settings + "/plugins/cache/market/bench/1/skills/build/SKILL.md",
      "Do it.",
    );
    assert.equal(await find(w, "codex"), "there");
    // Paseo does not say where this account is, so the usual folder would be a guess.
    assert.equal(await find(w, "codex", "codex-work"), "unknown");
  });

  test(`A diagnostic of Paseo on ${where} that fails is no answer`, async (t) => {
    const w = start(t);
    install(w, w.home + "/.claude");
    w.state.fails = true;
    await assert.rejects(find(w));
    await assert.rejects(find(w, "claude", "claude-work"));
  });
}

test("Nobody knows the plugins of a Paseo on another host", async (t) => {
  const w = here(t);
  install(w, w.home + "/.claude");
  process.env.PASEO_HOST = "host.example";
  assert.equal(await find(w), "unknown");
});
