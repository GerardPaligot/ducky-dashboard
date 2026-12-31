import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { test } from "node:test";
import { isAway } from "../../server/computers/away.ts";
import { pretend } from "../../server/computers/pretend.fixture.ts";
import { type Orchestrator } from "../../server/orchestrators/index.ts";
import { onComputer } from "../../server/orchestrators/together.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { type Provider } from "../../shared/schema/tools.ts";
import { orcaElsewhere, orcaOn } from "./server.ts";

// The skills of another computer with Orca, and what Ducky never asks its Orca.

const root = "/srv/app";
const usual = "/account/.claude";
const data = "/account/.config/orca";
const id = "plug@market";

// The commands that Orca 1.4.322 accepts only for its own computer.
const onlyHere = [
  ...["account", "environment", "pair", "skills install", "skills installed"],
  ...["skills share", "skills update"],
];
const isOnlyHere = (args: string[]) =>
  onlyHere.some((command) => (args.join(" ") + " ").startsWith(command + " "));

function world(answer: (args: string[]) => unknown = () => ({})) {
  const there = pretend();
  const asked: string[][] = [];
  const ask = async (args: string[], environment?: string) => {
    if (environment === "pairing") {
      asked.push(args);
      if (isOnlyHere(args)) throw Error("invalid_environment");
    }
    return answer(args);
  };
  const raw = orcaOn(there.link, "pairing", "Linux", ask);
  const tool = onComputer(raw, there.computer);
  const write = (path: string, value: unknown) => {
    mkdirSync(dirname(there.path(path)), { recursive: true });
    writeFileSync(
      there.path(path),
      typeof value === "string" ? value : JSON.stringify(value),
    );
  };
  const install = (settings: string, on?: boolean) => {
    write(settings + "/plugins/installed_plugins.json", {
      ...{ version: 2, plugins: { [id]: [{ scope: "user" }] } },
    });
    write(settings + "/settings.json", {
      ...(on !== undefined && { enabledPlugins: { [id]: on } }),
    });
  };
  const find = async (name: string, provider: Provider = "claude") => {
    const [found] = await tool.skills!({
      ...{ provider, names: [name], root: there.computer + ":" + root },
    });
    return found;
  };
  return { ask, asked, find, install, there, tool, write };
}

for (const [provider, folder] of [
  ["claude", usual + "/skills"],
  ["claude", "/account/.agents/skills"],
  ["claude", root + "/.claude/skills"],
  ["claude", root + "/.agents/skills"],
  ["codex", "/account/.codex/skills"],
] as const)
  test(`${provider} finds a skill of ${folder}`, async () => {
    const { asked, find, write } = world();
    assert.equal(await find("own", provider), "missing");
    write(folder + "/own/SKILL.md", "Do it.");
    assert.equal(await find("own", provider), "there");
    assert.equal(await find("other", provider), "missing");
    assert.deepEqual(asked, []);
  });

test("A skill of a plugin is there only while its plugin is on", async () => {
  const { find, install, write } = world();
  assert.equal(await find("plug:go"), "missing");
  install(usual, true);
  assert.equal(await find("plug:go"), "there");
  assert.equal(await find("plu:go"), "missing");
  install(usual, false);
  assert.equal(await find("plug:go"), "off");
  // Claude Code does not load a plugin that no file turns on.
  install(usual);
  assert.equal(await find("plug:go"), "off");
  // The project decides over the account, and its local file over both.
  write(root + "/.claude/settings.json", { enabledPlugins: { [id]: true } });
  assert.equal(await find("plug:go"), "there");
  write(root + "/.claude/settings.local.json", {
    enabledPlugins: { [id]: false },
  });
  assert.equal(await find("plug:go"), "off");
});

test("An account of Claude that Orca manages has its own skills and plugins", async () => {
  const { find, install, there, write } = world();
  const home = data + "/claude-profiles/one/home";
  const pointer = data + "/claude-profiles/selected-host";
  install(home, true);
  install(usual, false);
  write(home + "/skills/own/SKILL.md", "Do it.");
  // Orca leaves it empty for the own sign-in of Claude Code.
  write(pointer, "");
  assert.deepEqual(
    [await find("plug:go"), await find("own")],
    ["off", "missing"],
  );
  write(pointer, home);
  assert.deepEqual(
    [await find("plug:go"), await find("own")],
    ["there", "there"],
  );
  // Orca links the plugins of the account to the usual ones.
  const linked = data + "/claude-profiles/two/home";
  write(linked + "/settings.json", { enabledPlugins: { [id]: true } });
  symlinkSync(there.path(usual + "/plugins"), there.path(linked + "/plugins"));
  write(pointer, linked);
  assert.equal(await find("plug:go"), "there");
  // Nobody knows which folder it is, so nothing says that a skill is missing.
  write(pointer, "somewhere");
  assert.equal(await find("own"), "unknown");
});

test("An account of Codex that Orca manages has its own skills", async () => {
  const { find, there, write } = world();
  const home = data + "/codex-accounts/two/home";
  write(home + "/skills/own/SKILL.md", "Do it.");
  write(data + "/orca-profile-index.json", { activeProfileId: "main" });
  const db = there.database(data + "/profiles/main/profile-state.db");
  assert.equal(await find("own", "codex"), "unknown");
  db.exec("CREATE TABLE profile_state_documents (domain TEXT, payload TEXT)");
  const choose = (settings: object) => {
    db.exec("DELETE FROM profile_state_documents");
    db.prepare(
      "INSERT INTO profile_state_documents VALUES ('settings', ?)",
    ).run(
      JSON.stringify({
        codexManagedAccounts: [
          { id: "one", managedHomePath: "/account/nowhere" },
          { id: "two", managedHomePath: home },
        ],
        ...settings,
      }),
    );
  };
  choose({ activeCodexManagedAccountId: null });
  assert.equal(await find("own", "codex"), "missing");
  choose({ activeCodexManagedAccountId: "two" });
  assert.equal(await find("own", "codex"), "there");
  choose({
    activeCodexManagedAccountId: "one",
    activeCodexManagedAccountIdsByRuntime: { host: "two" },
  });
  assert.equal(await find("own", "codex"), "there");
  db.close();
});

test("Files that cannot be read never make a skill missing", async (t) => {
  const { find, install, there, write } = world();
  install(usual, true);
  // Claude Code wrote it, in a format that Ducky does not know.
  write(usual + "/settings.json", "{");
  assert.equal(await find("plug:go"), "unknown");
  install(usual, true);
  if (process.getuid!()) {
    const closed = there.path(usual);
    chmodSync(closed, 0);
    t.after(() => chmodSync(closed, 0o700));
    await assert.rejects(find("plug:go"), { code: "EACCES" });
    await assert.rejects(find("own"), { code: "EACCES" });
  }
  there.become("away");
  await assert.rejects(find("plug:go"), isAway);
});

test("Ducky sends the Orca of another computer nothing that Orca refuses from here", async () => {
  const { ask, asked, there, tool } = world();
  const place = there.computer + ":" + root;
  const agent = {
    ...{ id: there.computer + "_one", cwd: place, orchestrator: "orca" },
    ...{ provider: "claude", account: "active" },
    workspace: { id: place, name: "App" },
  } as Agent;
  const source = { root: place, name: "App", handle: "repo" };
  const input = {
    ...{ requestId: "r", provider: "claude", account: "active" },
    ...{ name: "Agent", prompt: "Fix it" },
  };
  const ready = async () => {};
  const skills = { provider: "claude", names: ["plug:go"], root: place };
  // Each part of the contract, so a new one does not compile without its line.
  const parts: Record<
    Exclude<keyof Orchestrator, "id" | "namesAtStart">,
    () => unknown
  > = {
    inventory: () => tool.inventory(),
    tools: () => tool.tools(),
    accounts: () => tool.accounts("claude"),
    models: () => tool.models("claude"),
    skills: () => tool.skills!(skills),
    records: () => tool.records!([agent.id]),
    quotas: () => tool.quotas?.(),
    firstRequests: () => tool.firstRequests?.([agent.id]),
    addProject: () => tool.addProject!(place),
    openCheckout: () => tool.openCheckout?.(source),
    createWorkspace: () => tool.createWorkspace(source, "main", "b", "Work"),
    launch: () => tool.launch(source, "main", "b", input, ready),
    launchIn: () => tool.launchIn(place, input, ready),
    send: () => tool.send(agent, "Go on", ready),
    rename: () => tool.rename(agent.id, "New"),
    completed: () => tool.completed(agent.id),
    asker: () => tool.asker!(agent.id),
    asking: () => tool.asking?.(agent.id),
    reply: () => undefined,
    answer: () => tool.answer(agent.id),
    worktrees: () => tool.worktrees(place),
    removeWorktree: () => tool.removeWorktree(place),
    stop: () => tool.stop?.(agent),
    open: () => tool.open!(agent),
    openFile: () => tool.openFile!(place, "a.md"),
  };
  // What each one does with the answer is not the question.
  for (const part of Object.values(parts))
    await (async () => part())().catch(() => {});
  const { check, originOf } = orcaElsewhere(ask);
  const saved = { ...there.saved, orca: "pairing" };
  await check!.run(saved, there.link).catch(() => {});
  await originOf!(saved, root).catch(() => {});
  assert.ok(asked.length > 12, String(asked.length));
  assert.deepEqual(asked.filter(isOnlyHere), []);
});

test("Another account there starts nothing, and never changes the one of this Mac", async () => {
  const { asked, there, tool } = world();
  const input = {
    ...{ requestId: "r", provider: "claude", account: "mine" },
    ...{ name: "Agent", prompt: "Fix it" },
  };
  await assert.rejects(
    tool.launchIn(there.computer + ":" + root, input, async () => {}),
    /Ducky cannot choose a Claude account in Orca on another computer/,
  );
  assert.deepEqual(asked, []);
});
