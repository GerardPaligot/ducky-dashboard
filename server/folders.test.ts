import "../testing/setup.ts";
import { folder } from "../testing/folder.ts";
import { checkout } from "./fixture.ts";
import { fakeServices } from "./services.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import { describe, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { botsOf } from "../shared/bots.ts";
import { globalPrompt } from "../shared/launch.ts";
import { type Bot } from "../shared/schema/bots.ts";
import { type FolderCheck, type FolderList } from "../shared/schema/folders.ts";
import { type SourceProject } from "../shared/schema/projects.ts";
import { teamId } from "../shared/schema/team.ts";
import { hasAgents } from "../shared/services.ts";
import { hasCode, hasList, withoutList } from "../shared/tasks.ts";
import { createOrca } from "../services/orca/server.ts";
import { createPaseo } from "../services/paseo/server.ts";
import { Refusal } from "./refusal.ts";
import { createDucky } from "./server.ts";
import { openProjects } from "./storage/projects.ts";
import { all, copying } from "./team.fixture.ts";

process.env.PASEO_HOME = folder("paseo-home");
delete process.env.PASEO_HOST;

const phone = "https://ducky.example.com";
const noApp = "Play Console does not show this app.";

function clone(parent: string, name: string) {
  const root = join(parent, name);
  memory.init(root, `https://github.com/example/${name}.git`);
  memory.setRef(root, "refs/remotes/origin/main", memory.commit(root, "Start"));
  memory.setDefault(root, "main");
}

// The home folder. `known` is in Paseo. `fresh` and `local` are beside it, and no tool
// has them.
function mac() {
  const tmp = folder("folders");
  for (const name of ["known", "fresh", "local"]) clone(tmp, name);
  memory.setOrigin(join(tmp, "local"), null);
  mkdirSync(join(tmp, "fresh/inside"));
  mkdirSync(join(tmp, "plain"));
  writeFileSync(join(tmp, "file"), "");
  return tmp;
}
// A clone outside the home folder.
function elsewhere() {
  const tmp = folder("elsewhere");
  clone(tmp, "away");
  return tmp;
}

type Mode =
  | "works"
  | "refuses"
  | "adds without an answer"
  | "stops while it adds"
  | "silent"
  | "absent";

async function world(
  t: TestContext,
  modes: { paseo?: Mode; orca?: Mode; checkout?: Mode } = {},
) {
  const tmp = mac();
  const at = (name: string) => join(tmp, name);
  symlinkSync(at("fresh"), at("shortcut"));
  const state: Record<"paseo" | "orca" | "checkout", Mode> = {
    ...{ paseo: "works", orca: "works" },
    // How Paseo opens the main checkout as a workspace.
    checkout: "works",
    ...modes,
  };
  // Everything that changes a tool, in order.
  const changes: string[][] = [];
  const inPaseo = [at("known")];
  const paseoNames = new Map<string, string>();
  const checkouts: string[] = [];
  const agents: Record<string, unknown>[] = [];
  const inOrca: string[] = [];
  const nameOf = (path: string) =>
    paseoNames.get(path) ?? path.slice(tmp.length + 1);
  // How many times Ducky asked a tool.
  const asked = { times: 0 };
  const answers = (tool: "paseo" | "orca") => {
    asked.times++;
    if (state[tool] === "silent") throw Error("secret");
    if (state[tool] === "absent")
      throw Object.assign(Error(), { code: "ENOENT" });
  };
  const add = <T>(
    tool: keyof typeof state,
    list: string[],
    path: string,
    answer: T,
  ) => {
    if (state[tool] === "refuses") throw Error("secret");
    list.push(path);
    if (state[tool] === "stops while it adds") {
      state[tool] = "silent";
      throw Error("secret");
    }
    if (state[tool] === "adds without an answer") throw Error("secret");
    return answer;
  };
  const paseo = createPaseo(async (args) => {
    answers("paseo");
    const [topic, verb] = args;
    if (topic === "daemon") return { serverId: "host" };
    if (topic === "ls") return agents;
    if (topic === "project" && verb === "ls")
      return inPaseo.map((path) => ({
        ...{ projectId: "id:" + path, name: nameOf(path), kind: "git", path },
      }));
    if (topic === "workspace" && verb === "ls")
      return checkouts.map((cwd) => ({
        ...{ workspaceId: "ws:" + cwd, name: nameOf(cwd), cwd },
        project: nameOf(cwd),
      }));
    changes.push(["paseo", ...args]);
    if (topic === "project") {
      const path = args[2];
      return add("paseo", inPaseo, path, { projectId: "id:" + path });
    }
    const cwd = args[args.indexOf("--path") + 1];
    return add("checkout", checkouts, cwd, {
      ...{ workspaceId: "ws:" + cwd, isolation: "local", name: nameOf(cwd) },
    });
  });
  const orca = createOrca(async (args) => {
    answers("orca");
    if (args[1] === "ps")
      return {
        truncated: false,
        worktrees: inOrca.map((path) => ({
          ...{ hostId: "local", workspaceKind: "git", isMainWorktree: true },
          ...{ repoId: "id:" + path, repo: nameOf(path), path },
        })),
      };
    if (args[1] === "list") return { truncated: false, agents: [] };
    changes.push(["orca", ...args]);
    const path = args[args.indexOf("--path") + 1];
    return add("orca", inOrca, path, { repo: { id: "id:" + path, path } });
  });
  const dbPath = join(tmp, "settings.db");
  // The repositories whose reader GitHub was asked about.
  const github = { down: false, asked: [] as string[] };
  const { local, remote } = createDucky(
    {
      ...fakeServices,
      dbPath,
      home: tmp,
      orchestrators: [paseo, orca],
      checkTasks: async () => ({}),
      async checkApp(app) {
        if (app === "com.example.private") throw new Refusal(409, noApp);
      },
      async readCommenter(repository) {
        if (github.down) throw Error("secret");
        github.asked.push(repository);
        return { account: "sample-owner", audience: "private" };
      },
      readSources: async () => ({ tasks: [], prs: [], issues: [], errors: {} }),
      readProjectSources: async () => ({ tasks: [], prs: [], errors: {} }),
    },
    phone,
  );
  const ports: number[] = [];
  for (const server of [local, remote!]) {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address === "object");
    ports.push(address.port);
  }
  t.after(() => local.close());
  const base = "http://127.0.0.1:" + ports[0];
  const get = async (path: string) => {
    const reply = await fetch(base + "/api/" + path);
    return { status: reply.status, body: await reply.json() };
  };
  const { csrf } = (await get("snapshot")).body;
  const headers = { "content-type": "application/json", "x-ducky-token": csrf };
  const post = async (path: string, body: unknown) => {
    const reply = await fetch(base + "/api/" + path, {
      method: "POST",
      headers: { ...headers, origin: base },
      body: JSON.stringify(body),
    });
    return { status: reply.status, body: await reply.json() };
  };
  const store = openProjects(dbPath);
  t.after(() => store.close());
  const link = (name: string, orchestrators: string[], extra: object = {}) =>
    post("projects", {
      sourceId: at(name),
      workspaceId: at(name),
      tasks: { tracker: "github" },
      orchestrators,
      ...extra,
    });
  // Asks as a device, which is paired when it has a cookie.
  const ask = (path: string, body?: unknown, cookie = "") =>
    new Promise<{ status: number; body: any; cookie: string }>(
      (resolve, reject) => {
        const sent = request({
          ...{ host: "127.0.0.1", port: ports[1], path: "/api/" + path },
          method: body ? "POST" : "GET",
          headers: {
            ...headers,
            host: new URL(phone).host,
            origin: phone,
            cookie,
          },
        });
        sent.on("error", reject);
        sent.on("response", async (response) => {
          let text = "";
          for await (const part of response) text += part;
          resolve({
            status: response.statusCode!,
            body: JSON.parse(text),
            cookie: response.headers["set-cookie"]?.[0].split(";")[0] ?? "",
          });
        });
        sent.end(body && JSON.stringify(body));
      },
    );
  async function pair() {
    const { key } = (await post("devices/key", {})).body;
    const { cookie } = await ask("pair", { key });
    return (path: string, body?: unknown) => ask(path, body, cookie);
  }
  const check = (path: string) => get(checking(path));
  const sources = async (): Promise<SourceProject[]> =>
    (await get("snapshot")).body.sources;
  return {
    agents,
    ask,
    at,
    changes,
    asked,
    check,
    checkouts,
    get,
    github,
    inPaseo,
    link,
    pair,
    paseoNames,
    post,
    sources,
    state,
    store,
  };
}

const checking = (path: string) => "folder?path=" + encodeURIComponent(path);
const reader = (path: string) =>
  "folder/commenter?path=" + encodeURIComponent(path);
const listing = (path: string) => "folders?path=" + encodeURIComponent(path);
const names = (list: FolderList) => list.folders.map((f) => f.name);

const adds = (changes: string[][]) =>
  changes
    .filter((c) => c[2] !== "create" || c[1] === "project")
    .map((c) => c[0]);

describe("Adding a project", { concurrency: 5 }, () => {
  test("One request adds a folder to both tools and to Ducky, and links it", async (t) => {
    const w = await world(t);
    const root = w.at("fresh");
    const before: FolderCheck = (await w.check(root)).body;
    assert.equal(before.id, root);
    assert.equal(before.repository, "example/fresh");
    assert.equal(before.added, false);
    assert.deepEqual(before.tools, [
      { id: "paseo", known: false },
      { id: "orca", known: false },
    ]);
    assert.deepEqual(w.changes, []);
    const { status, body } = await w.link("fresh", ["paseo", "orca"]);
    assert.equal(status, 200);
    assert.equal(body.project.workspaceId, root);
    // Orca lists the main checkout, so Paseo needs no workspace. No agent starts.
    assert.deepEqual(w.changes, [
      ["paseo", "project", "create", root, "--json"],
      ["orca", "repo", "add", "--path", root],
    ]);
    const { projects, sources } = (await w.get("snapshot")).body;
    assert.deepEqual(
      projects.map((p: { id: string }) => p.id),
      [body.project.id],
    );
    const source = sources.find((s: { id: string }) => s.id === root);
    assert.deepEqual(source.orchestrators, ["paseo", "orca"]);
    assert.equal(await memory.git.uncommitted(root), "");
    // The same request again changes nothing.
    assert.deepEqual((await w.link("fresh", ["paseo", "orca"])).body, body);
    assert.equal(w.changes.length, 2);
  });

  test("A project keeps the services of the form, and an app that cannot be read adds nothing", async (t) => {
    const w = await world(t);
    const add = (app: string) => w.link("fresh", ["orca"], { app });
    const refused = await add("com.example.private");
    assert.equal(refused.status, 409);
    assert.match(refused.body.error, /does not show this app/);
    assert.deepEqual(w.changes, []);
    assert.deepEqual(w.store.all(), []);
    const { status, body } = await add("com.example.fresh");
    assert.equal(status, 200);
    assert.deepEqual(adds(w.changes), ["orca"]);
    const { agents, crashes } = body.project.services;
    assert.deepEqual(agents, { tools: ["orca"] });
    assert.deepEqual(crashes, { app: "com.example.fresh" });
  });

  test("Another tool opens the main checkout before the only one that has it is removed", async (t) => {
    const w = await world(t);
    const { project } = (
      await w.link("fresh", ["orca"], { app: "com.example.fresh" })
    ).body;
    const change = () =>
      w.post("projects/services", {
        ...{ projectId: project.id, tools: ["paseo"] },
        ...{ tasks: project.tasks, app: "com.example.fresh" },
      });
    w.state.checkout = "refuses";
    const refused = await change();
    assert.equal(refused.status, 502);
    assert.match(refused.body.error, /does not list its main checkout yet/);
    assert.deepEqual(w.store.all()[0].services.agents.tools, ["orca"]);
    w.state.checkout = "works";
    assert.equal((await change()).status, 200);
    assert.deepEqual(w.checkouts, [w.at("fresh")]);
    const { projects, unavailable } = (await w.get("snapshot")).body;
    assert.deepEqual(unavailable ?? [], []);
    assert.equal(projects[0].outage, undefined);
    // The form gets the app, for a link that is made again.
    const { links } = (await w.check(w.at("fresh"))).body as FolderCheck;
    assert.equal(links[0].app, "com.example.fresh");
  });

  test("Paseo alone gets one workspace for the main checkout", async (t) => {
    const w = await world(t);
    assert.equal((await w.link("fresh", ["paseo"])).status, 200);
    assert.deepEqual(
      w.changes.map((c) => c.slice(0, 3)),
      [
        ["paseo", "project", "create"],
        ["paseo", "workspace", "create"],
      ],
    );
    const create = w.changes[1];
    assert.equal(create[create.indexOf("--isolation") + 1], "local");
    assert.equal(
      create[create.indexOf("--project") + 1],
      "id:" + w.at("fresh"),
    );
    assert.equal((await w.get("snapshot")).body.projects.length, 1);
  });

  test("A folder added without an agent tool gets its main checkout with the first one", async (t) => {
    const w = await world(t);
    const place = { workspaceId: w.at("fresh") };
    const idle = await w.link("fresh", [], { ...place, agents: "none" });
    assert.equal(idle.status, 200, JSON.stringify(idle.body));
    assert.equal(w.changes.length, 0);
    const again = await w.link("fresh", ["paseo"], place);
    assert.equal(again.status, 200, JSON.stringify(again.body));
    assert.equal(again.body.project.id, idle.body.project.id);
    assert.deepEqual(
      w.changes.map((c: string[]) => c.slice(0, 3)),
      [
        ["paseo", "project", "create"],
        ["paseo", "workspace", "create"],
      ],
    );
  });

  test("A folder that cannot be used is refused before anything changes", async (t) => {
    const w = await world(t);
    memory.cloneBare(w.at("fresh"), w.at("bare"));
    memory.addWorktree(w.at("bare"), w.at("topic"), { create: "topic" });
    for (const [name, reason] of [
      ["missing", /does not exist/],
      ["file", /is a file/],
      ["plain", /not a Git repository/],
      ["topic", /a worktree without a main checkout. Choose a normal clone/],
      ["bare", /Choose a normal clone/],
    ] as const) {
      const checked = await w.check(w.at(name));
      assert.equal(checked.status, 400, name);
      assert.match(checked.body.error, reason);
      const refused = await w.link(name, ["paseo", "orca"]);
      assert.equal(refused.status, 400, name);
      assert.match(refused.body.error, reason);
    }
    assert.match((await w.check("fresh")).body.error, /whole path/);
    assert.match((await w.link("fresh", [])).body.error, /Choose Paseo, Orca/);
    assert.deepEqual(w.changes, []);
    assert.deepEqual([...w.store.enabled()], []);
  });

  test("A folder is the same one when its path is written in another way", async (t) => {
    const w = await world(t);
    const root = w.at("fresh");
    const place = { workspaceId: root };
    assert.equal((await w.link("shortcut", ["orca"], place)).status, 200);
    assert.deepEqual(w.changes, [["orca", "repo", "add", "--path", root]]);
    for (const path of ["shortcut", "fresh/", "known/../fresh"]) {
      const { body } = await w.check(w.at(path));
      assert.equal(body.id, root);
      assert.ok(body.tools.find((x: { id: string }) => x.id === "orca").known);
      assert.equal((await w.link(path, ["orca"], place)).status, 200);
    }
    assert.equal(w.changes.length, 1);
  });

  test("When one tool fails, only that one is asked again", async (t) => {
    const w = await world(t, { orca: "refuses" });
    const failed = await w.link("fresh", ["paseo", "orca"]);
    assert.equal(failed.status, 502);
    assert.match(
      failed.body.error,
      /^Orca did not add this folder. Paseo has it./,
    );
    assert.doesNotMatch(failed.body.error, /secret/);
    assert.deepEqual([...w.store.enabled()], []);
    const { tools } = (await w.check(w.at("fresh"))).body;
    assert.deepEqual(tools, [
      { id: "paseo", known: true },
      { id: "orca", known: false },
    ]);
    w.state.orca = "works";
    w.changes.length = 0;
    assert.equal((await w.link("fresh", ["paseo", "orca"])).status, 200);
    assert.deepEqual(adds(w.changes), ["orca"]);
  });

  test("A tool that adds the folder without an answer did not fail", async (t) => {
    const w = await world(t, {
      paseo: "adds without an answer",
      orca: "adds without an answer",
    });
    assert.equal((await w.link("fresh", ["paseo", "orca"])).status, 200);
    assert.equal(w.changes.length, 2);
  });

  test("A tool that stops while it adds the folder did not confirm", async (t) => {
    const w = await world(t, { orca: "stops while it adds" });
    const failed = await w.link("fresh", ["paseo", "orca"]);
    assert.equal(failed.status, 502);
    assert.match(
      failed.body.error,
      /^Orca did not confirm, and Ducky could not read the list to check. Paseo has it./,
    );
    assert.doesNotMatch(failed.body.error, /did not add|secret/);
    assert.deepEqual([...w.store.enabled()], []);
    // It had the folder, so nothing is asked again.
    w.state.orca = "works";
    w.changes.length = 0;
    assert.equal((await w.link("fresh", ["paseo", "orca"])).status, 200);
    assert.deepEqual(w.changes, []);
  });

  test("A workspace that opens without an answer did not fail", async (t) => {
    const w = await world(t, { checkout: "adds without an answer" });
    const { status, body } = await w.link("fresh", ["paseo"]);
    assert.equal(status, 200);
    assert.equal(body.project.workspaceId, w.at("fresh"));
    assert.equal(w.changes.length, 2);
  });

  test("Nothing is linked while the main checkout does not open", async (t) => {
    const w = await world(t, { checkout: "refuses" });
    const failed = await w.link("fresh", ["paseo"]);
    assert.equal(failed.status, 502);
    assert.match(
      failed.body.error,
      /^Paseo has the project, but does not list its main checkout yet/,
    );
    assert.deepEqual(w.store.all(), []);
    assert.deepEqual([...w.store.enabled()], []);
    w.state.checkout = "works";
    w.changes.length = 0;
    assert.equal((await w.link("fresh", ["paseo"])).status, 200);
    assert.deepEqual(
      w.changes.map((c) => c.slice(0, 3)),
      [["paseo", "workspace", "create"]],
    );
  });

  test("A worktree without a base is refused before any tool gets the folder", async (t) => {
    const w = await world(t);
    memory.setDefault(w.at("fresh"), null);
    const refused = await w.link("fresh", ["paseo", "orca"], {
      workspaceId: undefined,
      ...{ workspaceName: "New", orchestrator: "orca" },
    });
    assert.equal(refused.status, 400);
    assert.match(refused.body.error, /Set origin\/HEAD/);
    assert.deepEqual(w.changes, []);
    assert.deepEqual([...w.store.enabled()], []);
  });

  test("A tool that cannot be used gives its reason and gets nothing", async (t) => {
    const w = await world(t, { orca: "absent" });
    const reasonOf = async (id: string) =>
      (await w.check(w.at("fresh"))).body.tools.find(
        (x: { id: string }) => x.id === id,
      ).problem;
    assert.match(await reasonOf("orca"), /Orca is not installed/);
    assert.equal(await reasonOf("paseo"), undefined);
    w.state.orca = "silent";
    assert.match(await reasonOf("orca"), /Orca answered with an error/);
    const refused = await w.link("fresh", ["paseo", "orca"]);
    assert.equal(refused.status, 409);
    assert.match(refused.body.error, /Orca .*Nothing was changed/);
    // Two projects of Paseo with one name would hide the workspaces of both.
    w.paseoNames.set(w.at("known"), "fresh");
    assert.match(
      await reasonOf("paseo"),
      /another project with the name fresh/,
    );
    assert.equal((await w.link("fresh", ["paseo"])).status, 409);
    assert.deepEqual(w.changes, []);
  });

  test("A project whose Paseo name is taken gets no workspace there", async (t) => {
    const w = await world(t);
    assert.equal((await w.link("fresh", ["paseo"])).status, 200);
    w.changes.length = 0;
    w.paseoNames.set(w.at("fresh"), "known");
    const { tools } = (await w.check(w.at("known"))).body;
    assert.ok(tools[0].known);
    assert.match(tools[0].problem, /another project with the name known/);
    const place = { workspaceId: undefined, workspaceName: "New" };
    for (const extra of [{}, { ...place, orchestrator: "paseo" }]) {
      const refused = await w.link("known", [], extra);
      assert.equal(refused.status, 409);
      assert.match(refused.body.error, /another project with the name known/);
    }
    assert.deepEqual(w.changes, []);
    // Orca can still show its main checkout.
    assert.equal((await w.link("known", ["orca"])).status, 200);
    assert.deepEqual(adds(w.changes), ["orca"]);
  });

  test("A folder inside a repository, or a worktree, gives the main checkout", async (t) => {
    const w = await world(t);
    const root = w.at("fresh");
    memory.addWorktree(root, w.at("topic"), { create: "topic" });
    mkdirSync(w.at("topic/deep"));
    for (const [name, moved] of [
      ["fresh", undefined],
      ["fresh/inside", "inside"],
      ["topic", "worktree"],
      ["topic/deep", "worktree"],
    ] as const) {
      const { body } = await w.check(w.at(name));
      assert.deepEqual([body.id, body.moved], [root, moved], name);
    }
    const added = { sourceId: w.at("topic/deep"), orchestrators: ["orca"] };
    assert.equal((await w.post("projects", added)).status, 200);
    assert.deepEqual(w.changes, [["orca", "repo", "add", "--path", root]]);
    assert.deepEqual([...w.store.enabled()], [root]);
  });

  test("Only a Git folder is needed to add a project", async (t) => {
    const w = await world(t);
    const root = w.at("local");
    const { body, status } = await w.check(root);
    assert.deepEqual([status, body.repository], [200, undefined]);
    const nothing = { code: "none", tasks: withoutList(root) };
    // Code needs an origin that its service reads.
    const refused = await w.link("local", ["paseo"], { tasks: nothing.tasks });
    assert.equal(refused.status, 400);
    assert.match(refused.body.error, /or choose None for Code/);
    assert.deepEqual(w.changes, []);
    const added = await w.link("local", [], { ...nothing, agents: "none" });
    assert.equal(added.status, 200, JSON.stringify(added.body));
    const { project } = added.body;
    assert.equal(project.name, "local");
    assert.deepEqual([hasAgents(project), hasCode(project)], [false, false]);
    assert.equal(hasList(project), false);
    // No tool learns of it, and nobody asks who posts there.
    assert.deepEqual([w.changes, w.github.asked], [[], []]);
    const { projects, unavailable } = (await w.get("snapshot")).body;
    assert.deepEqual(
      projects.map((p: { id: string }) => p.id),
      [project.id],
    );
    assert.deepEqual(unavailable ?? [], []);
    const { links } = (await w.check(root)).body as FolderCheck;
    assert.deepEqual([links[0].code, links[0].agents], ["none", "none"]);
    // An agent tool can come later.
    const later = await w.post("projects/services", {
      ...{ projectId: project.id, tools: ["paseo"], ...nothing },
    });
    assert.equal(later.status, 200, JSON.stringify(later.body));
    assert.deepEqual(w.store.all()[0].services.agents.tools, ["paseo"]);
  });

  test("A folder whose origin is not on GitHub keeps its work on this Mac", async (t) => {
    const w = await world(t);
    const root = w.at("local");
    memory.setOrigin(root, "https://code.example.com/team/local.git");
    assert.equal((await w.check(root)).body.repository, undefined);
    const added = await w.link("local", ["orca"], {
      ...{ code: "none", tasks: withoutList(root) },
    });
    assert.equal(added.status, 200, JSON.stringify(added.body));
    assert.equal(hasCode(added.body.project), false);
    assert.deepEqual(adds(w.changes), ["orca"]);
  });

  test("A project without tasks is added, and a second try does only what is missing", async (t) => {
    const w = await world(t, { orca: "refuses" });
    const root = w.at("fresh");
    const request = { sourceId: root, orchestrators: ["paseo", "orca"] };
    const none = await w.post("projects", { sourceId: root });
    assert.equal(none.status, 400);
    assert.match(none.body.error, /Choose Paseo, Orca/);
    const failed = await w.post("projects", request);
    assert.equal(failed.status, 502);
    assert.match(failed.body.error, /^Orca did not add this folder/);
    assert.deepEqual([...w.store.enabled()], []);
    w.state.orca = "works";
    w.changes.length = 0;
    for (const _ of ["again", "after an answer that was lost"])
      assert.deepEqual(await w.post("projects", request), {
        status: 200,
        body: { ok: true },
      });
    assert.deepEqual(w.changes, [["orca", "repo", "add", "--path", root]]);
    // A project that only a tool knows is not there.
    assert.deepEqual(
      (await w.sources()).map((s) => [s.id, s.orchestrators, s.repository]),
      [[root, ["paseo", "orca"], "example/fresh"]],
    );
    assert.deepEqual((await w.get("snapshot")).body.projects, []);
    assert.equal((await w.check(root)).body.added, true);
  });

  test("A removed project hides its agents, and comes back with its links and bots", async (t) => {
    const w = await world(t);
    const [known, fresh] = [w.at("known"), w.at("fresh")];
    w.checkouts.push(known);
    w.agents.push({
      ...{ id: "one", name: "Work", provider: "codex", status: "running" },
      ...{ updatedAt: "2026-01-01", cwd: known, workspaceId: "ws:" + known },
    });
    const first = await w.link("known", []);
    assert.equal(first.status, 200);
    assert.equal((await w.link("fresh", ["orca"])).status, 200);
    const bot = {
      ...{ id: crypto.randomUUID(), sourceId: known, name: "Reviewer" },
      ...{ picture: "cat", kind: "reviewer", instructions: "", comments: true },
      settings: {
        ...{ orchestrator: "paseo", account: "codex", provider: "codex" },
        ...{ model: "one", reasoning: "high" },
      },
    };
    const saving = { type: "save", bots: [bot] };
    assert.equal((await w.post("bots", saving)).status, 200);
    const read = async () => {
      const { agents, bots, projects } = (await w.get("snapshot")).body;
      // Every overview has the time when each service was read.
      for (const project of projects)
        for (const service of project.uses) delete service.readAt;
      return { agents, bots, projects };
    };
    const before = await read();
    assert.equal(before.agents.length, 1);
    w.changes.length = 0;
    for (const _ of ["once", "twice"])
      assert.deepEqual(await w.post("projects/remove", { sourceId: known }), {
        status: 200,
        body: { ok: true },
      });
    const { agents, projects } = await read();
    assert.deepEqual(agents, []);
    assert.deepEqual(
      projects.map((p: { sourceId: string }) => p.sourceId),
      [fresh],
    );
    const refused = await w.post("bots", saving);
    assert.equal(refused.status, 403);
    assert.equal(refused.body.error, "Add this project to Ducky first.");
    const { body } = await w.check(known);
    assert.deepEqual([body.added, body.links[0].gone], [false, false]);
    assert.equal((await w.post("projects", { sourceId: known })).status, 200);
    assert.deepEqual(await read(), before);
    // Nothing changed in the tools.
    assert.deepEqual(w.changes, []);
    assert.equal((await w.post("projects/remove", {})).status, 400);
  });

  test("The followed project says if it is in Ducky, also when no tool lists it", async (t) => {
    const w = await world(t);
    const place = async () => {
      const request = {
        ...{ requestId: crypto.randomUUID(), orchestrator: "paseo" as const },
        ...{ provider: "codex" as const, profile: "auto" as const },
        instructions: "Fix it",
      };
      const run = { ...request, type: "start", prompt: globalPrompt(request) };
      return (await w.post("action", run)).body.error;
    };
    assert.equal(
      await place(),
      "Add the project of DUCKY_REPOSITORY to Ducky first.",
    );
    w.store.enable(checkout);
    assert.deepEqual(
      (await w.sources()).map((s) => [s.canStart, s.orchestrators, s.outage]),
      [[true, [], undefined]],
    );
    assert.match(await place(), /^No agent tool has the current repository/);
    w.state.orca = "silent";
    assert.match(await place(), /^Ducky could not check Orca/);
    await w.post("projects/remove", { sourceId: checkout });
    assert.equal(
      await place(),
      "Add the project of DUCKY_REPOSITORY to Ducky first.",
    );
  });
});

describe("Browsing the folders of the Mac", { concurrency: 5 }, () => {
  test("The list has the visible folders only, and marks repositories and projects", async (t) => {
    const w = await world(t);
    for (const name of [".secret", "Library", "Documents", "Pictures"])
      mkdirSync(w.at(name));
    mkdirSync(w.at("Pictures/Photos Library.photoslibrary"));
    mkdirSync(w.at("plain/deep"));
    // Ducky does not look in Documents only for this.
    memory.init(w.at("Documents"));
    symlinkSync(w.at("plain/deep"), w.at("way"));
    symlinkSync(w.at("file"), w.at("note"));
    symlinkSync(w.at("nowhere"), w.at("broken"));
    symlinkSync(w.at("Library"), w.at("caches"));
    symlinkSync(elsewhere(), w.at("out"));
    w.store.enable(w.at("known"));
    const row = (name: string, more: object = {}) => ({
      ...{ id: w.at(name), name, git: false, added: false },
      ...more,
    });
    const { status, body } = await w.get(listing(w.at(".")));
    assert.equal(status, 200);
    assert.deepEqual(body, {
      ...{ id: w.at("."), name: "~" },
      folders: [
        row("Documents"),
        row("fresh", { git: true }),
        row("known", { git: true, added: true }),
        row("local", { git: true }),
        row("Pictures"),
        row("plain"),
        row("way", { id: w.at("plain/deep") }),
      ],
    });
    assert.deepEqual((await w.get(listing(w.at("Pictures")))).body.folders, []);
  });

  test("It starts where most projects are, and ends at the home folder", async (t) => {
    const w = await world(t);
    const start = async (): Promise<FolderList> =>
      (await w.get("folders")).body;
    assert.equal((await start()).id, w.at("."));
    const away = folder("others");
    const ids = [
      ...["work/a", "work/b", "known"].map(w.at),
      ...["a", "b", "c"].map((name) => join(away, name)),
      // An old Paseo project, and one on another host.
      ...["android", "box:/work/a", "box:/work/b", "box:/work/c"],
    ];
    mkdirSync(w.at("work/a"), { recursive: true });
    ids.forEach((id) => w.store.enable(id));
    const work = await start();
    assert.deepEqual(
      [work.id, work.name, work.parent, names(work)],
      [w.at("work"), "~/work", w.at("."), ["a"]],
    );
    const { body: home } = await w.get(listing(work.parent!));
    assert.equal(home.parent, undefined);
    chmodSync(w.at("work"), 0);
    assert.equal((await start()).id, w.at("."));
    chmodSync(w.at("work"), 0o700);
  });

  test("Nobody can open another folder, or learn if it exists", async (t) => {
    const w = await world(t);
    const away = elsewhere();
    mkdirSync(w.at(".secret/in"), { recursive: true });
    mkdirSync(w.at("Library/in"), { recursive: true });
    symlinkSync(away, w.at("out"));
    const home = w.at(".");
    const forbidden = [
      ...["missing", "file", ".secret", ".secret/in", "Library", "library/in"],
      ...["out", "out/away", "out/..", "out/../missing", "..", "plain/../.."],
    ].map((name) => home + "/" + name);
    forbidden.push(away, "/", "/missing", "", "fresh", "~/fresh", "/a\0b");
    const device = await w.pair();
    const refusals = await Promise.all(
      forbidden.flatMap((path) =>
        [w.get, device].map(async (ask) => {
          const { status, body } = await ask(listing(path));
          return JSON.stringify({ path: undefined, status, body });
        }),
      ),
    );
    assert.equal(new Set(refusals).size, 1);
    assert.match(refusals[0], /403.*Ducky cannot show this folder/);
    // A path that leads back is the folder itself.
    const { body } = await w.get(listing(home + "/plain/../fresh/"));
    assert.equal(body.id, w.at("fresh"));
  });

  test("A paired device gets the same folders as the Mac, and any other nothing", async (t) => {
    const w = await world(t);
    w.store.enable(w.at("known"));
    const device = await w.pair();
    const change = { sourceId: w.at("fresh"), orchestrators: ["orca"] };
    for (const path of ["folders", listing(w.at("fresh"))])
      assert.deepEqual((await device(path)).body, (await w.get(path)).body);
    for (const [path, body] of [
      ["folders"],
      [listing(w.at("."))],
      [checking(w.at("fresh"))],
      ["projects", change],
      ["projects/remove", { sourceId: w.at("known") }],
    ] as const) {
      const { status, body: answer } = await w.ask(path, body);
      assert.equal(status, 401, path);
      assert.deepEqual(Object.keys(answer), ["error"]);
    }
    assert.deepEqual(w.changes, []);
    assert.equal((await device("projects", change)).status, 200);
    const removal = { sourceId: w.at("known") };
    assert.equal((await device("projects/remove", removal)).status, 200);
    assert.deepEqual([...w.store.enabled()], [w.at("fresh")]);
  });

  test("Ducky says who posts on the repository of a folder before it is in Ducky", async (t) => {
    const w = await world(t);
    const device = await w.pair();
    const answer = {
      status: 200,
      body: { account: "sample-owner", audience: "private" },
    };
    assert.deepEqual(await w.get(reader(w.at("fresh/inside"))), answer);
    assert.partialDeepStrictEqual(await device(reader(w.at("fresh"))), answer);
    assert.deepEqual(w.github.asked, ["example/fresh", "example/fresh"]);
    assert.deepEqual([w.changes, [...w.store.enabled()]], [[], []]);
    w.github.down = true;
    const failed = await w.get(reader(w.at("fresh")));
    assert.equal(failed.status, 502);
    assert.match(
      failed.body.error,
      /^Ducky could not read your GitHub account/,
    );
    assert.doesNotMatch(failed.body.error, /secret/);
    assert.equal((await w.get("folder/commenter")).status, 400);
  });

  test("The form that checked a folder does not wait for the tools again to know who posts", async (t) => {
    const w = await world(t);
    const { body } = await w.get(checking(w.at("fresh/inside")));
    const { times } = w.asked;
    assert.ok(times > 0);
    assert.equal((await w.get(reader(body.id))).status, 200);
    assert.equal(w.asked.times, times);
    assert.deepEqual(w.github.asked, ["example/fresh"]);
  });

  test("A device learns nothing about the repository of a folder that it cannot choose", async (t) => {
    const w = await world(t);
    const away = join(elsewhere(), "away");
    mkdirSync(w.at(".secret"));
    clone(w.at(".secret"), "vault");
    const device = await w.pair();
    // Also when the Mac checked it before.
    assert.equal((await w.get(checking(away))).status, 200);
    for (const path of [away, w.at(".secret/vault"), "/missing"]) {
      const { body, status } = await device(reader(path));
      assert.equal(status, 403, path);
      assert.match(body.error, /^From this device, you can choose only/);
    }
    assert.equal((await w.ask(reader(w.at("fresh")))).status, 401);
    assert.deepEqual(w.github.asked, []);
    assert.equal((await w.get(reader(away))).status, 200);
  });

  test("My team works from a paired device", async (t) => {
    const w = await world(t);
    const sourceId = w.at("known");
    w.store.enable(sourceId);
    const device = await w.pair();
    const bot: Bot = {
      ...{ id: crypto.randomUUID(), sourceId, name: "Writer" },
      ...{ picture: "cat", kind: "implementer", comments: false },
      settings: { orchestrator: "paseo", account: "codex", provider: "codex" },
      instructions: "",
    };
    assert.equal(
      (await device("bots", { type: "save", bots: [bot] })).status,
      200,
    );
    const now = (await device("snapshot")).body;
    const copy = all(copying(now, sourceId));
    assert.equal((await device("team", copy)).status, 200);
    const own = { ...bot, id: crypto.randomUUID(), sourceId: teamId };
    const bots = [{ ...own, name: "Second" }];
    assert.equal((await device("bots", { type: "save", bots })).status, 200);
    const team = botsOf((await device("snapshot")).body.bots, teamId);
    assert.deepEqual(
      team.map((b) => b.name),
      ["Writer", "Second"],
    );
    assert.equal((await w.ask("team", copy)).status, 401);
  });

  test("A folder that macOS closes says to allow it, and the others still open", async (t) => {
    const w = await world(t);
    const closed = w.at("fresh");
    chmodSync(closed, 0);
    const device = await w.pair();
    for (const ask of [w.get, device]) {
      for (const path of [listing(closed), checking(closed)]) {
        const { status, body } = await ask(path);
        assert.equal(status, 502);
        assert.match(
          body.error,
          /on your Mac, in System Settings, Privacy & Security, Files/,
        );
      }
      const { body: home } = await ask(listing(w.at(".")));
      assert.deepEqual(names(home), ["fresh", "known", "local", "plain"]);
      assert.equal(home.folders[0].git, false);
      assert.equal((await ask(listing(w.at("plain")))).status, 200);
    }
    chmodSync(closed, 0o700);
    assert.equal((await w.get(listing(closed))).status, 200);
  });

  test("The Mac can choose any folder, and a device only one that it can see", async (t) => {
    const w = await world(t);
    const away = join(elsewhere(), "away");
    mkdirSync(w.at(".secret"));
    clone(w.at(".secret"), "vault");
    symlinkSync(away, w.at("out"));
    // Its main checkout is outside the home folder.
    memory.addWorktree(away, w.at("topic"), { create: "topic" });
    const device = await w.pair();
    const request = (sourceId: string) => ({
      ...{ sourceId, workspaceId: sourceId, orchestrators: ["orca"] },
      tasks: { tracker: "github" },
    });
    const forbidden = [
      ...["missing", "file", ".secret", ".secret/vault", "out", "topic"].map(
        w.at,
      ),
      ...[away, "/missing", "/", "fresh", w.at(".") + "/out/../away"],
    ];
    const seen = new Set<string>();
    for (const path of forbidden)
      for (const [route, change] of [
        [checking(path)],
        ["projects", request(path)],
        ["projects", { sourceId: path, orchestrators: ["orca"] }],
      ] as const) {
        const { status, body } = await device(route, change);
        seen.add(JSON.stringify({ status, body }));
      }
    assert.equal(seen.size, 1);
    assert.match([...seen][0], /403.*Add another folder on your Mac/);
    assert.deepEqual(w.changes, []);
    assert.equal((await w.check("~/fresh")).body.id, w.at("fresh"));
    assert.equal((await w.check(w.at("topic"))).body.id, away);
    const added = await w.post("projects", {
      ...{ sourceId: away, orchestrators: ["paseo"] },
    });
    assert.equal(added.status, 200);
    // Its path is on the page of the device since then.
    const { status, body } = await device(checking(away));
    assert.deepEqual([status, body.added], [200, true]);
    assert.equal((await device("projects", request(away))).status, 200);
  });
});
