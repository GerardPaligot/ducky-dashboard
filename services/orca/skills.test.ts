import "../../testing/setup.ts";
import assert from "node:assert/strict";
import {
  chmodSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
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
const plugin = "/account/.claude/plugins/cache/plug";

// The commands that Orca 1.4.322 accepts only for its own computer.
const onlyHere = [
  ...["account", "environment", "pair", "skills install", "skills installed"],
  ...["skills share", "skills update"],
];

// What a real Orca says to each command, as far as Ducky reads it.
function answers([group, action]: string[]): unknown {
  const chat = { kind: "structured", sessionId: "two" };
  const made = { id: "repo::" + root, path: root };
  const row = {
    ...{ hostId: "local", workspaceKind: "git", isMainWorktree: true },
    ...{ repoId: "repo", repo: "App", path: root, branch: "main" },
    agents: [
      {
        ...{ paneKey: "p", orcaSessionId: "one", state: "done" },
        ...{ agentType: "claude", updatedAt: 1 },
      },
    ],
  };
  switch (`${group} ${action}`) {
    case "worktree ps":
      return { truncated: false, worktrees: [row] };
    case "worktree create":
      return {
        worktree: made,
        launch: { worktreeId: made.id, outcome: chat },
      };
    case "agent launch":
      return { worktreeId: made.id, outcome: chat };
    case "agent list":
      return { truncated: false, agents: [] };
    case "agent installed":
      return { agents: [{ id: "claude", name: "Claude" }] };
    case "agent models":
      return { models: [] };
    case "agent read":
      return { kind: "chat", limited: false, entries: [] };
    case "agent send":
      return { status: "accepted" };
    case "chat rename":
      return { applied: true };
    case "repo add":
      return { repo: { id: "repo" } };
    case "repo list":
      return { repos: [] };
    default:
      return { runtime: { reachable: true } };
  }
}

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
    write(plugin + "/skills/go/SKILL.md", "Do it.");
    write(settings + "/plugins/installed_plugins.json", {
      ...{
        version: 2,
        plugins: { [id]: [{ scope: "user", installPath: plugin }] },
      },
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

test("A plugin has only the skills that are in its folder", async () => {
  const { asked, find, install, there, tool, write } = world();
  install(usual, true);
  const about = plugin + "/.claude-plugin/plugin.json";
  // Its marketplace can say where they are, and Ducky does not read that.
  assert.equal(await find("plug:other"), "unknown");
  write(about, { name: "plug" });
  assert.equal(await find("plug:other"), "missing");
  write(plugin + "/commands/other.md", "Do it.");
  assert.equal(await find("plug:other"), "there");
  // It can name more folders: one of skills, or one skill.
  for (const [skills, file] of [
    ["./more/", "more/far/SKILL.md"],
    [["./one/near"], "one/near/SKILL.md"],
  ] as const) {
    const name = "plug:" + file.split("/").at(-2);
    write(about, { name: "plug", skills });
    assert.equal(await find(name), "missing");
    write(`${plugin}/${file}`, "Do it.");
    assert.equal(await find(name), "there");
  }
  write(about, { name: "plug", commands: { deep: { source: "./deep.md" } } });
  assert.equal(await find("plug:deep"), "unknown");
  // Several skills read the list and the settings once.
  there.state.asked.length = 0;
  await tool.skills!({
    ...{ provider: "claude", names: ["plug:go", "plug:other"] },
    root: there.computer + ":" + root,
  });
  const reads = there.state.asked.filter((what) => what === "read");
  // The pointer of Orca is the fifth.
  assert.equal(reads.length, 5);
  // The list still has it, and its folder is gone.
  rmSync(there.path(plugin), { recursive: true });
  assert.equal(await find("plug:go"), "missing");
  assert.deepEqual(asked, []);
});

test("The name of an account there comes from the folder of its skills", async () => {
  const { there, tool, write } = world();
  const seen: unknown[] = [];
  there.programs.claude = ({ set }) => {
    seen.push(set);
    return { loggedIn: true, email: "me@example.com" };
  };
  const home = data + "/claude-profiles/one/home";
  const pointer = data + "/claude-profiles/selected-host";
  const nameOf = async () => (await tool.accounts("claude"))[0].name;
  assert.equal(await nameOf(), "me@example.com");
  write(pointer, home);
  assert.equal(await nameOf(), "me@example.com");
  assert.deepEqual(seen, [undefined, { CLAUDE_CONFIG_DIR: home }]);
  // Nobody knows the folder, so no other account gives its name.
  write(pointer, "somewhere");
  assert.equal(await nameOf(), "Signed-in account");
  assert.equal(seen.length, 2);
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
  // Orca writes at this moment, which says nothing about the format.
  db.exec("PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE");
  await assert.rejects(find("own", "codex"), { code: "EIO" });
  db.exec("COMMIT");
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
  const { ask, asked, there, tool } = world(answers);
  there.folder(root);
  there
    .database(data + "/agent-session-domain.db")
    .exec(
      "CREATE TABLE agent_session_records (session_id TEXT, record_json TEXT)",
    );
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
  // Each one goes on to its end, so that no later command is missed.
  for (const [name, part] of Object.entries(parts))
    if (name === "openFile") await assert.rejects(async () => part());
    else await part();
  const { check, originOf } = orcaElsewhere(ask);
  const saved = { ...there.saved, orca: "pairing" };
  await check!.run(saved, there.link);
  await originOf!(saved, root);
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
