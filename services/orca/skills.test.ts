import "../../testing/setup.ts";
import { folder } from "../../testing/folder.ts";
import assert from "node:assert/strict";
import {
  chmodSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { isAway } from "../../server/computers/away.ts";
import { pretend } from "../../server/computers/pretend.fixture.ts";
import { type Orchestrator } from "../../server/orchestrators/index.ts";
import { onComputer } from "../../server/orchestrators/together.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { type Provider } from "../../shared/schema/tools.ts";
import { createOrca, orcaElsewhere, orcaOn } from "./server.ts";
import { orcaThere } from "./there.fixture.ts";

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
      return {};
  }
}

const isOnlyHere = (args: string[]) =>
  onlyHere.some((command) => (args.join(" ") + " ").startsWith(command + " "));

const linuxHere = { platform: "linux", data };

function world(
  answer: (args: string[]) => unknown = () => ({}),
  { platform, data } = linuxHere,
) {
  const there = pretend();
  there.there.platform = platform;
  const asked: string[][] = [];
  // The Orca of this Mac, with its pairing.
  const ask = async (args: string[]) => {
    asked.push(args);
    if (isOnlyHere(args)) throw Error("invalid_environment");
    return {};
  };
  const path =
    platform === "darwin"
      ? "/Applications/Orca.app/Contents/Resources/bin/orca"
      : undefined;
  const own = orcaThere(there, path, answer, data);
  const raw = orcaOn(
    there.link,
    "pairing",
    "Linux",
    { folder: folder("no-orca") },
    ask,
  );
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
  const find = async (
    name: string,
    provider: Provider = "claude",
    account?: string,
  ) => {
    const [found] = await tool.skills!({
      ...{
        provider,
        account,
        names: [name],
        root: there.computer + ":" + root,
      },
    });
    return found;
  };
  return { ask, asked, find, install, own, there, tool, write };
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
  assert.equal(await find("plug:other"), "noSkill");
  write(plugin + "/commands/other.md", "Do it.");
  assert.equal(await find("plug:other"), "there");
  // It can name more folders: one of skills, or one skill.
  for (const [skills, file] of [
    ["./more/", "more/far/SKILL.md"],
    [["./one/near"], "one/near/SKILL.md"],
  ] as const) {
    const name = "plug:" + file.split("/").at(-2);
    write(about, { name: "plug", skills });
    assert.equal(await find(name), "noSkill");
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

test("Only the window of an agent there is asked of the Orca of this Mac", async () => {
  const { ask, asked, own, there, tool } = world(answers);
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
    glance: () => tool.glance(),
    inventory: () => tool.inventory(),
    tools: () => tool.tools(),
    accounts: () => tool.accounts("claude"),
    models: () => tool.models("claude"),
    skills: () => tool.skills!(skills),
    parentOf: () => tool.parentOf?.(agent.id),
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
    if (["open", "openFile"].includes(name))
      await assert.rejects(async () => part());
    else await part();
  await orcaElsewhere(ask).check!.run(there.saved, there.link);
  // The accounts are asked with the command of that computer.
  assert.ok(own.asked.some(([group]) => group === "account"));
  assert.deepEqual(asked.map((args) => args.join(" ")).sort(), [
    "agent list",
    "environment list",
    "status",
  ]);
});

test("The skills are those of the account of the start, whichever one Orca uses now", async () => {
  const { find, there, write } = world();
  const homeOf = (account: string) => `${data}/claude-profiles/${account}/home`;
  write(homeOf("one") + "/settings.json", {});
  write(homeOf("two") + "/skills/own/SKILL.md", "Do it.");
  write(data + "/claude-profiles/selected-host", homeOf("one"));
  const own = (account?: string) => find("own", "claude", account);
  assert.equal(await own("two"), "there");
  assert.equal(await own("one"), "missing");
  // Without a choice, the one of now.
  assert.deepEqual([await own("active"), await own()], ["missing", "missing"]);
  write(data + "/claude-profiles/selected-host", homeOf("two"));
  assert.deepEqual([await own("active"), await own()], ["there", "there"]);
  assert.equal(await own("one"), "missing");
  // The own sign-in of Claude Code has the usual folder.
  assert.equal(await own("system"), "missing");
  write(usual + "/skills/own/SKILL.md", "Do it.");
  assert.equal(await own("system"), "there");
  // Nobody knows where the skills of this one are.
  assert.equal(await own("gone"), "unknown");

  const codex = (account: string) => find("mine", "codex", account);
  assert.equal(await codex("four"), "unknown");
  write(data + "/orca-profile-index.json", { activeProfileId: "main" });
  const db = there.database(data + "/profiles/main/profile-state.db");
  db.exec("CREATE TABLE profile_state_documents (domain TEXT, payload TEXT)");
  db.prepare("INSERT INTO profile_state_documents VALUES ('settings', ?)").run(
    JSON.stringify({
      codexManagedAccounts: ["three", "four"].map((id) => ({
        ...{ id, managedHomePath: `/account/${id}` },
      })),
      activeCodexManagedAccountId: "three",
    }),
  );
  db.close();
  write("/account/four/skills/mine/SKILL.md", "Do it.");
  assert.deepEqual(
    [await codex("four"), await codex("three"), await codex("system")],
    ["there", "missing", "missing"],
  );
  assert.equal(await codex("gone"), "unknown");
});

test("The accounts there are chosen by its own command, and never through this Mac", async () => {
  const { asked, own, there, tool } = world(answers);
  own.accounts = ["one", "two"].map((id) => ({
    ...{ id, email: id + "@example.com", organizationUuid: id },
  }));
  own.active = "one";
  there.folder(root);
  const input = {
    ...{ requestId: "r", provider: "claude", account: "two" },
    ...{ name: "Agent", prompt: "Fix it" },
  };
  const place = there.computer + ":" + root;
  const { account } = await tool.launchIn(place, input, async () => {});
  assert.deepEqual([account, own.active], ["two", "two"]);
  assert.ok(own.asked.some(([group]) => group === "agent"));
  assert.deepEqual(asked, []);
});

test("The data, the accounts and the skills are found in the Orca of a Mac", async () => {
  const data = "/account/Library/Application Support/orca";
  const { find, own, there, tool, write } = world(answers, {
    ...{ platform: "darwin", data },
  });
  const home = data + "/claude-profiles/one/home";
  write(data + "/claude-profiles/selected-host", home);
  write(home + "/skills/own/SKILL.md", "Do it.");
  assert.equal(await find("own"), "there");
  own.accounts = [
    { id: "one", email: "me@example.com", organizationUuid: "one" },
  ];
  own.active = "one";
  assert.ok((await tool.accounts("claude")).some((a) => a.id === "one"));
  const db = there.database(data + "/agent-session-domain.db");
  db.exec(
    "CREATE TABLE agent_session_records (session_id TEXT, record_json TEXT)",
  );
  db.prepare("INSERT INTO agent_session_records VALUES ('one', ?)").run(
    JSON.stringify({
      provider: "codex",
      providerHandleChain: [{ handle: { threadId: "t1" } }],
    }),
  );
  db.close();
  const [record] = await tool.records!([there.computer + "_one"]);
  assert.ok("sessions" in record && record.sessions?.includes("t1"));
});

test("The Orca of this computer has the plugins of each account too", async (t) => {
  const home = folder("home");
  const project = folder("project");
  const { HOME } = process.env;
  process.env.HOME = home;
  t.after(() => {
    process.env.HOME = HOME;
  });
  const at = join(home, "orca");
  const tool = createOrca(async () => ({}), at);
  const save = (path: string, value: unknown) => {
    mkdirSync(dirname(join(home, path)), { recursive: true });
    writeFileSync(
      join(home, path),
      typeof value === "string" ? value : JSON.stringify(value),
    );
  };
  const find = async (provider: Provider, account?: string) => {
    const names = ["plug:go"];
    const [found] = await tool.skills!({
      ...{ provider, account, names, root: project },
    });
    return found;
  };
  save("cache/skills/go/SKILL.md", "Do it.");
  const install = (settings: string) => {
    save(settings + "/plugins/installed_plugins.json", {
      plugins: { [id]: [{ installPath: join(home, "cache") }] },
    });
    save(settings + "/settings.json", { enabledPlugins: { [id]: true } });
  };
  // An Orca without accounts has the usual folder.
  assert.equal(await find("claude"), "missing");
  install(".claude");
  assert.equal(await find("claude"), "there");
  assert.equal(await find("claude", "system"), "there");
  save("orca/claude-profiles/one/home/settings.json", {});
  assert.equal(await find("claude", "one"), "missing");
  install("orca/claude-profiles/two/home");
  assert.equal(await find("claude", "two"), "there");
  assert.equal(await find("claude", "gone"), "unknown");

  assert.equal(await find("codex"), "missing");
  // Nobody knows the folder of an account without the database of Orca.
  save("orca/orca-profile-index.json", { activeProfileId: "main" });
  assert.equal(await find("codex", "three"), "unknown");
  const state = join(at, "profiles/main/profile-state.db");
  mkdirSync(dirname(state), { recursive: true });
  const db = new DatabaseSync(state);
  t.after(() => db.close());
  // Another format.
  assert.equal(await find("codex", "three"), "unknown");
  db.exec("CREATE TABLE profile_state_documents (domain TEXT, payload TEXT)");
  db.prepare("INSERT INTO profile_state_documents VALUES ('settings', ?)").run(
    JSON.stringify({
      codexManagedAccounts: ["three", "four"].map((id) => ({
        ...{ id, managedHomePath: join(home, id) },
      })),
      activeCodexManagedAccountId: "three",
    }),
  );
  save("three/config.toml", "");
  save("four/config.toml", `[plugins."${id}"]`);
  save("four/plugins/cache/market/plug/1/skills/go/SKILL.md", "Do it.");
  assert.deepEqual(
    [await find("codex", "three"), await find("codex", "four")],
    ["missing", "there"],
  );
  assert.equal(await find("codex"), "missing");
  assert.equal(await find("codex", "gone"), "unknown");
  // Orca writes at this moment, which says nothing about the plugin.
  db.exec("PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE");
  await assert.rejects(find("codex", "four"), { code: "EIO" });
  db.exec("COMMIT");
});
