import "./fixture.ts";
import { folder, prepared } from "./prepared.fixture.ts";
import { fakeServices } from "./services.fixture.ts";
import { describe, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { type FolderCheck } from "../shared/schema/folders.ts";
import { createOrca } from "./orchestrators/orca.ts";
import { createPaseo } from "./orchestrators/paseo.ts";
import { createDucky } from "./server.ts";
import { openProjects } from "./storage/projects.ts";

process.env.PASEO_HOME = folder("paseo-home");
delete process.env.PASEO_HOST;

const git = (cwd: string, ...args: string[]) =>
  execFileSync(
    "git",
    ["-c", "user.name=T", "-c", "user.email=t@example.com", ...args],
    { cwd, stdio: "pipe", encoding: "utf8" },
  );

const phone = "https://ducky.example.com";

// `known` is in Paseo. `fresh` and `local` are beside it, and no tool has them.
const mac = prepared("folders", (tmp) => {
  for (const name of ["known", "fresh", "local"]) {
    const root = join(tmp, name);
    git(tmp, "init", "-q", "-b", "main", root);
    git(root, "commit", "-q", "--allow-empty", "-m", "Start");
    if (name === "local") continue;
    const address = `https://github.com/example/${name}.git`;
    git(root, "remote", "add", "origin", address);
    git(root, "update-ref", "refs/remotes/origin/main", "HEAD");
    git(root, "remote", "set-head", "origin", "main");
  }
  mkdirSync(join(tmp, "fresh/inside"));
  mkdirSync(join(tmp, "plain"));
  writeFileSync(join(tmp, "file"), "");
});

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
  const inOrca: string[] = [];
  const nameOf = (path: string) =>
    paseoNames.get(path) ?? path.slice(tmp.length + 1);
  const answers = (tool: "paseo" | "orca") => {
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
    if (topic === "ls") return [];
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
  const { local, remote } = createDucky(
    {
      ...fakeServices,
      dbPath,
      orchestrators: [paseo, orca],
      checkIssues: async () => {},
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
  // Asks as a paired device.
  async function pair() {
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
    const { key } = (await post("devices/key", {})).body;
    const { cookie } = await ask("pair", { key });
    return (path: string, body?: unknown) => ask(path, body, cookie);
  }
  const check = (path: string) =>
    get("folder?path=" + encodeURIComponent(path));
  return {
    at,
    changes,
    check,
    get,
    link,
    pair,
    paseoNames,
    post,
    state,
    store,
  };
}

const adds = (changes: string[][]) =>
  changes
    .filter((c) => c[2] !== "create" || c[1] === "project")
    .map((c) => c[0]);

describe("Adding a project", { concurrency: 5 }, () => {
  test("One request adds a folder to both tools, enables it and links it", async (t) => {
    const w = await world(t);
    const root = w.at("fresh");
    const before: FolderCheck = (await w.check(root)).body;
    assert.equal(before.id, root);
    assert.equal(before.repository, "example/fresh");
    assert.equal(before.enabled, false);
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
    assert.ok(source.enabled);
    assert.equal(git(root, "status", "--porcelain"), "");
    // The same request again changes nothing.
    assert.deepEqual((await w.link("fresh", ["paseo", "orca"])).body, body);
    assert.equal(w.changes.length, 2);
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

  test("A folder that cannot be used is refused before anything changes", async (t) => {
    const w = await world(t);
    git(w.at("fresh"), "worktree", "add", "-q", "-b", "topic", w.at("topic"));
    git(w.at("plain"), "init", "-q", "--bare", w.at("bare"));
    for (const [name, reason] of [
      ["missing", /does not exist/],
      ["file", /is a file/],
      ["plain", /not a Git repository/],
      ["fresh/inside", /inside a repository. Choose .*fresh instead/],
      ["topic", /is a worktree. Choose its main checkout instead: .*fresh\./],
      ["bare", /Choose a normal clone/],
      ["local", /no GitHub origin/],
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
    git(w.at("fresh"), "remote", "set-head", "origin", "--delete");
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

  test("A list of folders that cannot be read is not an empty one", async (t) => {
    const w = await world(t, { paseo: "silent" });
    const { status, body } = await w.get("folders");
    assert.equal(status, 502);
    assert.match(body.error, /Paseo/);
  });

  test("A disabled project is enabled, and the other choices stay", async (t) => {
    const w = await world(t);
    const first = await w.link("known", []);
    assert.equal(first.status, 200);
    assert.deepEqual(adds(w.changes), []);
    assert.equal((await w.link("fresh", ["orca"])).status, 200);
    const [known, fresh] = [w.at("known"), w.at("fresh")];
    await w.post("selection", { ids: [], listed: [known, fresh] });
    const { body } = await w.check(known);
    assert.equal(body.enabled, false);
    assert.equal(body.links[0].gone, false);
    const again = await w.link("known", []);
    assert.equal(again.body.project.id, first.body.project.id);
    assert.deepEqual([...w.store.enabled()], [known]);
  });

  test("Ducky finds the main checkouts beside the known projects", async (t) => {
    const w = await world(t);
    git(w.at("fresh"), "worktree", "add", "-q", "-b", "topic", w.at("topic"));
    assert.deepEqual((await w.get("folders")).body, {
      folders: ["fresh", "local"].map((name) => ({ id: w.at(name), name })),
    });
  });

  test("A paired device can choose only a project that a tool knows", async (t) => {
    const w = await world(t);
    const ask = await w.pair();
    assert.equal((await ask("folders")).status, 403);
    // It cannot learn which folders exist.
    const answers = await Promise.all(
      ["fresh", "missing"].map((name) =>
        ask("folder?path=" + encodeURIComponent(w.at(name))),
      ),
    );
    for (const { status, body } of answers) {
      assert.equal(status, 403);
      assert.match(
        body.error,
        /only a project that Paseo or Orca already knows/,
      );
    }
    const request = (name: string) => ({
      sourceId: w.at(name),
      workspaceId: w.at(name),
      tasks: { tracker: "github" },
      orchestrators: ["orca"],
    });
    assert.equal((await ask("projects", request("fresh"))).status, 403);
    assert.deepEqual(w.changes, []);
    assert.equal((await ask("projects", request("known"))).status, 200);
  });
});
