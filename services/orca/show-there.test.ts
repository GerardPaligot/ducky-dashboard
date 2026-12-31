import "../../testing/setup.ts";
import { folder } from "../../testing/folder.ts";
import { enable } from "../../server/prepared.fixture.ts";
import assert from "node:assert/strict";
import { once } from "node:events";
import { type AddressInfo } from "node:net";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import {
  computersWith,
  linux,
  pretend,
} from "../../server/computers/pretend.fixture.ts";
import { onComputer, together } from "../../server/orchestrators/together.ts";
import { createDucky } from "../../server/server.ts";
import { fakeServices } from "../../server/services.fixture.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { chat, desktop, reply, terminal } from "./desktop.fixture.ts";
import { createOrca, orcaOn } from "./server.ts";
import { orcaThere } from "./there.fixture.ts";

const where =
  "Look for “Fix the total” in the workspace “App” in Orca on this Mac, below Garage.";

// The adapter of one computer that is paired with the Orca of this Mac.
async function world(t: TestContext) {
  const orca = await desktop(t);
  const on = (pairing: string, saved = linux) => {
    const there = pretend(saved);
    const tool = onComputer(
      orcaOn(there.link, pairing, saved.name, orca.place, orca.ask),
      saved.id,
    );
    return (id: string) =>
      tool.open!({
        ...{ id: `${saved.id}_${id}`, title: "Fix the total" },
        workspace: { id: saved.id + ":/srv/app", name: "App" },
      } as Agent);
  };
  return { ...orca, on, open: on("pairing") };
}

const says = (message: string) => ({ status: 409, message });

test("Open shows a chat and a terminal of another computer, and only shows them", async (t) => {
  const { key, on, open, state } = await world(t);
  await open("one");
  await open("tab:leaf");
  assert.deepEqual(
    state.requests.map(({ authToken, method, params }) => ({
      ...{ authToken, method, params },
    })),
    [
      ["chat-tab", "chat-leaf"],
      ["tab", "leaf"],
    ].map(([tabId, leafId]) => ({
      ...{ authToken: key, method: "terminal.reveal" },
      params: {
        ...{ tabId, leafId, worktreeId: "app::/srv/app" },
        executionHostId: "runtime:pairing",
      },
    })),
  );
  assert.equal(state.fronts, 2);
  // The fixture refuses every command that is not one of these.
  assert.deepEqual(
    new Set(state.commands.map((c) => c.args.join(" "))),
    new Set(["status", "environment list", "agent list"]),
  );
  // Orca is already in front, or this computer cannot say it.
  state.stuck = true;
  await on("pairing")("one");
});

test("A terminal opens by the ID that the page knows, also once Orca gave it another one", async (t) => {
  const { open, state } = await world(t);
  state.agents.pairing = [{ ...terminal, orcaSessionId: "new" }];
  await open("tab:leaf");
  await open("new");
  assert.equal(state.requests.length, 2);
});

test("A command that fails on this Mac is no reason to refuse", async (t) => {
  const { open, state } = await world(t);
  for (const command of ["status", "environment"]) {
    state.silent = [command];
    await open("one");
  }
  assert.equal(state.fronts, 2);
});

test("The same project on two computers opens on the one of the agent", async (t) => {
  const { on, state } = await world(t);
  state.pairings.push({ id: "other", name: "Attic" });
  state.agents.other = [chat, terminal];
  state.workspaces.other = state.workspaces.pairing;
  await on("other", { ...linux, id: "computer-5e6f7a8b" })("one");
  await on("pairing")("one");
  assert.deepEqual(
    state.requests.map((r) => r.params.executionHostId),
    ["runtime:other", "runtime:pairing"],
  );
});

test("Each reason why Orca cannot show it has its own words, and says where to look", async (t) => {
  const { open, state } = await world(t);
  const refused = async (reason: string, place = where) => {
    await assert.rejects(open("one"), says(`${reason} ${place}`));
    assert.equal(state.fronts, 0);
  };
  const fails = (code: string, message = "private") => {
    state.says = (socket, request) =>
      reply(socket, request, {
        ok: false,
        error: { code, message },
      });
  };
  const windowless = "Orca has no open window on this Mac. Open one first.";

  fails("method_not_found");
  await refused(
    "This version of Orca on this Mac cannot show a conversation of another computer for Ducky.",
  );
  fails("runtime_error", "renderer_unavailable");
  await refused(windowless);
  const late =
    "Orca on this Mac did not answer in time. It can still show the conversation.";
  fails("runtime_error", "terminal_reveal_timeout");
  await refused(late);
  state.says = () => {};
  await refused(late);
  state.says = undefined;

  state.workspaces.pairing = [];
  await refused(
    "Orca on this Mac does not have this workspace in its list of The Linux computer, or could not load the conversation there.",
  );
  state.app = { running: true, desktopWindowStatus: "openable" };
  await refused(windowless);

  // Orca would say that it shows this one too, so nobody asks.
  const asked = state.requests.length;
  state.workspaces.pairing = [chat.worktreeId];
  state.agents.pairing = [terminal];
  await refused("This conversation was closed in Orca.");
  // A list with only a part of the agents says no more than a list that failed.
  for (const change of [{ truncated: true }, { silent: ["agent"] }]) {
    Object.assign(state, { truncated: false }, change);
    await refused(
      "The Orca of The Linux computer did not say if this conversation is still there.",
    );
  }
  state.pairings = [];
  await refused(
    "Orca on this Mac is not paired with The Linux computer any more. Pair it again first.",
    where.replace("Garage", "The Linux computer"),
  );
  assert.equal(state.requests.length, asked);
});

test("Orca is closed when it says so, without its file, and when nobody listens any more", async (t) => {
  const closed = says("Orca is closed on this Mac. Open it first. " + where);
  const one = await world(t);
  one.state.app = { running: false };
  // The other computer does not answer, and nobody has to wait for it.
  one.state.hangs = true;
  await assert.rejects(one.open("one"), closed);
  assert.deepEqual(one.state.requests, []);
  for (const leaves of ["all", "file", "nothing"] as const) {
    const { open, quit, state } = await world(t);
    // It ends just after its answer.
    quit(leaves);
    await assert.rejects(open("one"), closed);
    assert.equal(state.fronts, 0);
  }
});

test("The key of Orca never goes to a program of another account", async (t) => {
  const { open, state } = await world(t);
  t.mock.method(process as { getuid(): number }, "getuid", () => -1);
  await assert.rejects(
    open("one"),
    says("Orca is closed on this Mac. Open it first. " + where),
  );
  assert.deepEqual(state.requests, []);
});

test("An answer or a file with another form is never taken for a conversation on screen", async (t) => {
  const { file, open, state } = await world(t);
  const unclear = says(
    "Orca on this Mac answered in a way that Ducky does not know, so the conversation is perhaps not on screen. " +
      where,
  );
  const answers: NonNullable<typeof state.says>[] = [
    (socket) => socket.write("no JSON\n"),
    (socket, r) => reply(socket, r, { ok: true, result: { shown: true } }),
    (socket, r) =>
      reply(socket, r, { ok: true, result: { reveal: { navigated: "yes" } } }),
    (socket, r) => reply(socket, r, { ok: false, error: { code: "new" } }),
    (socket) => socket.end(),
  ];
  for (const answer of answers) {
    state.says = answer;
    await assert.rejects(open("one"), unclear);
  }
  assert.equal(state.requests.length, answers.length);
  state.says = undefined;
  // Another row is enough to not know if the conversation is gone.
  state.agents.pairing = [terminal, { session: "one" }];
  await assert.rejects(open("one"), unclear);
  for (const paneKey of ["one-part", "three:parts:here"]) {
    state.agents.pairing = [{ ...chat, paneKey }];
    await assert.rejects(open("one"), unclear);
  }
  state.agents.pairing = [chat];
  for (const text of ["{", "{}", '{"authToken":"k","transports":[]}']) {
    writeFileSync(file, text);
    await assert.rejects(open("one"), unclear);
  }
  assert.equal(state.fronts, 0);
});

test("An answer in several parts, after signs that Orca still works, counts", async (t) => {
  const { open, state } = await world(t);
  state.says = (socket, { id }) => {
    const answer = JSON.stringify({
      ...{ id, ok: true, result: { reveal: { navigated: true } } },
    });
    socket.write('{"_keepalive":true}\n\n' + answer.slice(0, 20));
    setTimeout(() => socket.write(answer.slice(20) + "\n"), 20);
  };
  await open("one");
  assert.equal(state.fronts, 1);
});

// The page of Ducky, with an agent of this Mac and one of another computer.
async function serve(t: TestContext) {
  const orca = await desktop(t);
  const there = pretend();
  there.folder("/srv/app");
  const computers = computersWith(there);
  const mac: string[][] = [];
  const row = {
    ...{ orcaSessionId: "one", paneKey: chat.paneKey, state: "done" },
    ...{ agentType: "codex", conversationName: "Fix the total" },
    updatedAt: 1_700_000_000_000,
  };
  const state = { lists: true, rows: [row], stopped: [] as string[] };
  // The list comes from the Orca there, and only Open asks the one of this Mac.
  orcaThere(there, undefined, async ([, command]) => {
    if (command !== "ps") return { truncated: false, agents: [] };
    if (!state.lists) throw Error("private");
    return {
      truncated: false,
      worktrees: [
        {
          ...{ hostId: "local", workspaceKind: "git", isMainWorktree: true },
          ...{ repoId: "app", repo: "app", path: "/srv/app" },
          ...{
            branch: "refs/heads/main",
            displayName: "App",
            agents: state.rows,
          },
        },
      ],
    };
  });
  // Orca cannot stop an agent, and another tool can.
  const stop = async (agent: Agent) => void state.stopped.push(agent.id);
  const here = {
    ...createOrca(async (args) => {
      mac.push(args);
      return args[1] === "ps"
        ? { truncated: false, worktrees: [] }
        : { truncated: false, agents: [] };
    }),
    stop,
  };
  const tool = together(here, computers, ({ name, orca: pairing }, link) => ({
    ...orcaOn(link, pairing, name, orca.place, orca.ask),
    stop,
  }));
  const dbPath = join(folder("open"), "ducky.sqlite");
  const { local } = createDucky({
    ...{ ...fakeServices, computers, dbPath, orchestrators: [tool] },
  });
  local.listen(0, "127.0.0.1");
  await once(local, "listening");
  t.after(() => {
    local.close();
    computers.close();
  });
  const { port } = local.address() as AddressInfo;
  const origin = "http://127.0.0.1:" + port;
  const { csrf } = await (await fetch(origin + "/api/snapshot")).json();
  // What the page shows.
  await tool.inventory();
  mac.length = 0;
  const act = (type: "open" | "stop") => async (id: string) => {
    const answer = await fetch(origin + "/api/action", {
      method: "POST",
      headers: {
        origin,
        "content-type": "application/json",
        "x-ducky-token": csrf,
      },
      body: JSON.stringify({ type, id }),
    });
    return { status: answer.status, error: (await answer.json()).error };
  };
  return {
    ...{ computers, mac, orca, state },
    ...{ open: act("open"), stop: act("stop") },
    link: () => enable(dbPath, there.computer + ":/srv/app"),
  };
}

test("The page opens an agent that it shows, also when its list is late, and hears the reason", async (t) => {
  const { computers, link, mac, open, orca, state } = await serve(t);
  const id = linux.id + "_one";
  // Its project is not in Ducky yet.
  assert.equal((await open(id)).status, 404);
  link();
  mac.length = 0;
  // Its next list does not come, and Open does not wait for it.
  state.lists = false;
  assert.deepEqual(await open(id), { status: 200, error: undefined });
  assert.equal(orca.state.requests.length, 1);
  assert.deepEqual(mac, []);
  orca.state.agents.pairing = [];
  assert.deepEqual(await open(id), {
    status: 409,
    error: "This conversation was closed in Orca. " + where,
  });
  orca.state.pairings = [];
  assert.match((await open(id)).error, /is not paired with The Linux computer/);
  // Its Orca or the computer was turned off after the page was read, so its last list does not
  // count any more.
  for (const off of [{ orca: undefined }, { orca: "pairing", on: false }]) {
    computers.change((all) => all.map((c) => ({ ...c, ...off })));
    assert.match((await open(id)).error, /no longer available/);
  }
  // One that the page never had.
  assert.equal((await open(linux.id + "_other")).status, 404);
});

test("Only Open takes an agent from the last list", async (t) => {
  const { link, state, stop } = await serve(t);
  link();
  const id = linux.id + "_one";
  assert.deepEqual(await stop(id), { status: 200, error: undefined });
  assert.deepEqual(state.stopped, ["one"]);
  // It is in the last list, and not in the one of now.
  state.rows = [];
  assert.equal((await stop(id)).status, 404);
  assert.deepEqual(state.stopped, ["one"]);
});
