import "../testing/setup.ts";
import { wholePage } from "./whole-page.fixture.ts";
import { folder } from "../testing/folder.ts";
import { fakeServices, usualTools, singlyOf } from "./services.fixture.ts";
import { link } from "./prepared.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import { describe, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { renameSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { globalPrompt, launchPrompt } from "../shared/launch.ts";
import { type LaunchRequest } from "../shared/schema/launch.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { type OrchestratorId } from "../shared/schema/tools.ts";
import { type Orchestrator } from "./orchestrators/index.ts";
import { type InventoryAgent } from "./orchestrators/inventory.ts";
import { type Message } from "./push.ts";
import { createDucky } from "./server.ts";
import { type Services } from "./services.ts";
import { createFailureLog } from "./sources/problems.ts";
import { withServices } from "../shared/services.ts";

function checkout(name: string) {
  const root = folder(name);
  memory.init(root, `git@github.com:example/${name}.git`);
  memory.setRef(root, "refs/remotes/origin/main", memory.commit(root, "base"));
  memory.setDefault(root, "main");
  return root;
}

const phone = "https://ducky.example.com";
const minute = 60_000;

type State = "answers" | "fails" | "absent";

// Three linked projects: one that only Orca knows, one that only Paseo knows, and
// one that both know. Each has an agent at rest in the tools that know it.
async function world(
  t: TestContext,
  {
    orca = "answers" as State,
    without = undefined as "orca" | "paseo" | undefined,
  } = {},
) {
  const roots = {
    orca: checkout("orca"),
    paseo: checkout("paseo"),
    both: checkout("both"),
  };
  type Name = keyof typeof roots;
  const included = (...names: Name[]) => names.filter((n) => n !== without);
  const known: Record<OrchestratorId, Name[]> = {
    orca: included("orca", "both"),
    paseo: included("paseo", "both"),
  };
  const state = {
    orca,
    paseo: "answers" as State,
    // What each agent does.
    status: "idle" as InventoryAgent["status"],
    updatedAt: new Date(Date.now() - minute).toISOString(),
    // Both tools forget the workspace of this project.
    removed: undefined as Name | undefined,
    // The tools cannot tell which project has this workspace.
    ambiguous: undefined as Name | undefined,
    launched: [] as string[],
    acted: [] as string[],
    sent: [] as Message[],
  };
  const tool = (id: "orca" | "paseo"): Orchestrator => ({
    id,
    async inventory() {
      if (state[id] === "fails") throw Error("private");
      if (state[id] === "absent") return null;
      const names = known[id].filter(
        (name) => name !== state.removed && name !== state.ambiguous,
      );
      return {
        projects: known[id].map((name) => ({
          root: roots[name],
          name,
          handle: name,
          git: true,
        })),
        workspaces: names.map((name) => ({
          path: roots[name],
          root: roots[name],
          name: "Main",
          handle: name,
        })),
        agents: names.map((name) => ({
          id: `${id}-${name}`,
          title: `Work of ${id} in ${name}`,
          parsableTitle: "",
          provider: "codex",
          updatedAt: state.updatedAt,
          status: state.status,
          unread: state.status === "done",
          taskId: "1",
          cwd: roots[name],
          path: roots[name],
          reusable: true,
        })),
        ambiguous: state.ambiguous && [roots[state.ambiguous]],
        busy: [],
      };
    },
    accounts: async () => [{ id: "codex", name: "Codex", usable: true }],
    ...{ models: async () => [], tools: usualTools },
    createWorkspace: async () => ({ id: "/ducky-test/new", name: "New" }),
    async launch(_source, _base, _branch, request) {
      state.launched.push(request.requestId);
      return { agentId: "new", workspaceId: "/ducky-test/new" };
    },
    launchIn: async () => ({ agentId: "new" }),
    // Its projects are older than the choice of a harness, so their bots start with a plugin.
    skills: async ({ names }) => names.map(() => "there" as const),
    send: async () => ({}),
    rename: async () => {},
    completed: async () => true,
    answer: () => Promise.reject(Error()),
    worktrees: async () => [],
    removeWorktree: async () => {},
    async stop(agent) {
      state.acted.push(agent.id);
    },
  });
  const sources = {
    tasks: [{ id: "1", title: "Task", url: "" }],
    prs: [],
    errors: {},
  };
  // What the log of the server has.
  const lines: string[] = [];
  const services: Services = {
    ...fakeServices,
    failures: createFailureLog((l) => l.includes("A refresh") || lines.push(l)),
    dbPath: join(folder("outages"), "projects.sqlite"),
    orchestrators: [tool("orca"), tool("paseo")],
    ...singlyOf(() => sources),
    readSources: async () => ({ ...sources }),
    readProjectSources: async () => sources,
    readTaskDetail: async (id) => ({
      id,
      title: "Task",
      url: "",
      description: "",
    }),
    readTaskPRs: async () => ({ prs: [], partial: false }),
    readOpenPR: async () => undefined,
    checkTasks: async ({ tasks }) =>
      tasks.id ? { name: "Tasks " + tasks.id } : {},
    async sendPush(_to, message) {
      state.sent.push(message);
      return true;
    },
  };
  async function start() {
    const { local, observe } = createDucky(services, phone);
    local.listen(0, "127.0.0.1");
    t.after(() => local.close());
    await once(local, "listening");
    const address = local.address();
    assert.ok(address && typeof address === "object");
    const origin = "http://127.0.0.1:" + address.port;
    const get = (path: string) => fetch(origin + "/api/" + path);
    // The state of a project with nothing at work is on its page.
    const snapshot = () =>
      wholePage(
        async (route) => (await get(route)).json() as Promise<Snapshot>,
        services.dbPath!,
      );
    const { csrf } = await snapshot();
    const post = (path: string, body: unknown) =>
      fetch(origin + "/api/" + path, {
        method: "POST",
        headers: {
          origin,
          "content-type": "application/json",
          "X-Ducky-Token": csrf!,
        },
        body: JSON.stringify(body),
      });
    // Only what is at work, which reads each tool once.
    const work = async (): Promise<Snapshot> => (await get("snapshot")).json();
    return { get, post, snapshot, work, observe, close: () => local.close() };
  }
  const names = included("orca", "paseo", "both").filter(
    (name) => orca !== "absent" || name !== "orca",
  );
  const linked = link(
    services.dbPath!,
    names.map((name, i) =>
      withServices({
        name: "Tasks " + (100 + i),
        repository: "example/" + name,
        sourceId: roots[name],
        workspaceId: roots[name],
        workspaceName: "Main",
        tasks: { tracker: "asana", kind: "project", id: String(100 + i) },
      }),
    ),
  );
  // After the links, because Ducky asks only the tools that a project uses.
  const ducky = await start();
  const ids = Object.fromEntries(
    names.map((name, i) => [name, linked[i].id]),
  ) as Record<Name, string>;
  const launchOf = (
    name: Name,
    orchestrator: OrchestratorId = "orca",
  ): LaunchRequest & { prompt: string } => {
    const request: LaunchRequest = {
      requestId: crypto.randomUUID(),
      projectId: ids[name],
      taskId: "1",
      orchestrator,
      provider: "codex",
      account: "codex",
      profile: "auto",
      instructions: "",
    };
    return {
      ...request,
      prompt: launchPrompt(request, {
        ...sources,
        agents: [],
        projects: [
          withServices({
            id: ids[name],
            name: "",
            repository: "example/" + name,
            sourceId: roots[name],
            workspaceId: roots[name],
            workspaceName: "Main",
            tasks: { tracker: "asana", kind: "project", id: "100" },
          }),
        ],
      }),
    };
  };
  // Makes every Git command of a project fail, until it is called again.
  const toggleGit = (name: Name, fails: boolean) => {
    const [from, to] = fails ? [".git", ".away"] : [".away", ".git"];
    renameSync(join(roots[name], from), join(roots[name], to));
  };
  // An answer that does not fit a link is checked again for some minutes. This one was
  // already there before them.
  const passMinutes = () => {
    const db = new DatabaseSync(services.dbPath!);
    db.exec(`UPDATE projectProblems SET since = since - ${5 * minute}`);
    db.close();
  };
  // The answer that Ducky trusts in the end.
  const settled = async () => {
    await ducky.snapshot();
    passMinutes();
    return ducky.snapshot();
  };
  return {
    ...{ ...ducky, start, state, known, roots, ids, launchOf, toggleGit },
    ...{ passMinutes, settled, lines },
    address: (repository: string) =>
      memory.setOrigin(roots.orca, `git@github.com:example/${repository}.git`),
  };
}

type World = Awaited<ReturnType<typeof world>>;

const shown = ({ projects = [] }: Snapshot) =>
  projects.map((p) => p.repository.split("/")[1]).sort();
const everyProject = ["both", "orca", "paseo"];
const outageOf = ({ projects }: Snapshot, id: string) =>
  projects?.find((p) => p.id === id)?.outage;
// Without the time when each service was read, which every overview has.
const untimed = ({ projects = [] }: Snapshot) =>
  projects.map((p) => ({
    ...p,
    uses: p.uses?.map((service) => ({ ...service, readAt: undefined })),
  }));
const agentIds = ({ agents }: Pick<Snapshot, "agents">) =>
  agents.map((a) => a.id).sort();

// Each has its own folders and server.
describe("Outages", { concurrency: 5 }, () => {
  for (const [tool, name, other] of [
    ["orca", "Orca", "paseo"],
    ["paseo", "Paseo", "orca"],
  ] as const)
    for (const failure of ["fails", "absent"] as const)
      test(`A project stays when ${name} ${failure === "fails" ? "does not answer" : "is not found"} once`, async (t) => {
        const w = await world(t);
        const before = await w.snapshot();
        assert.deepEqual(shown(before), everyProject);
        assert.equal(outageOf(before, w.ids[tool]), undefined);
        const worked = await w.work();
        w.state[tool] = failure;
        // One failure says nothing yet, and hides nothing.
        const once = await w.work();
        assert.deepEqual(untimed(once), untimed(worked));
        assert.deepEqual(agentIds(once), agentIds(before));
        const during = await w.snapshot();
        assert.deepEqual(shown(during), everyProject);
        const outage = outageOf(during, w.ids[tool]);
        assert.match(outage?.reason ?? "", new RegExp(name));
        assert.ok(outage?.blocked);
        assert.ok(Date.now() - Date.parse(outage.readAt ?? "") < minute);
        // Its agents keep their place, their task and their account.
        const facts = (data: Snapshot) =>
          data.agents.map((a) => [a.id, a.taskId, a.account, a.workspace]);
        assert.deepEqual(facts(during), facts(before));
        const page = await w.get("projects/" + w.ids[tool]);
        assert.equal(page.status, 200);
        const detail: Snapshot = await page.json();
        assert.deepEqual(agentIds(detail), [`${tool}-${tool}`]);
        assert.equal(detail.tasks.length, 1);
        assert.equal(
          (await w.get(`projects/${w.ids[tool]}/tasks/1`)).status,
          200,
        );
        // The project of the other tool did not change, and the one that both know
        // can still start an agent.
        assert.equal(outageOf(during, w.ids[other]), undefined);
        assert.equal(outageOf(during, w.ids.both)?.blocked, false);
        w.state[tool] = "answers";
        assert.deepEqual(untimed(await w.snapshot()), untimed(before));
      });

  test("A project stays when Git cannot read its address once", async (t) => {
    const w = await world(t);
    const before = await w.snapshot();
    w.toggleGit("orca", true);
    const during = await w.snapshot();
    assert.deepEqual(shown(during), everyProject);
    const outage = outageOf(during, w.ids.orca);
    assert.match(outage?.reason ?? "", /Git/);
    assert.ok(outage?.blocked && outage.readAt);
    assert.equal(outageOf(during, w.ids.paseo), undefined);
    assert.equal(outageOf(during, w.ids.both), undefined);
    const facts = (data: Snapshot) =>
      data.agents.map((a) => [a.id, a.branch, a.taskLinks, a.progress]);
    assert.ok(before.agents.every((a) => a.branch && a.progress));
    assert.deepEqual(facts(during), facts(before));
    assert.equal((await w.get("projects/" + w.ids.orca)).status, 200);
    const refused = await w.post("launch", w.launchOf("orca"));
    assert.equal(refused.status, 502);
    assert.match((await refused.json()).error, /Git/);
    assert.deepEqual(w.state.launched, []);
    w.toggleGit("orca", false);
    assert.deepEqual(untimed(await w.snapshot()), untimed(before));
    assert.equal((await w.post("launch", w.launchOf("orca"))).status, 200);
  });

  for (const [name, change, said] of [
    [
      "Git gives another address",
      (w) => w.address("other"),
      /repository of this project is example\/other, and you linked example\/orca/,
    ],
    [
      "Git gives no address",
      (w) => memory.setOrigin(w.roots.orca, null),
      /^Git gave no address for this project, and you linked example\/orca/,
    ],
    [
      "its workspace is not found",
      (w) => (w.state.removed = "orca"),
      /workspace of this project is gone/,
    ],
    [
      "another project has its name",
      (w) => (w.state.ambiguous = "orca"),
      /have the same name/,
    ],
  ] as [string, (w: World) => unknown, RegExp][])
    test(`A project stays for some minutes when ${name}, and starts nothing`, async (t) => {
      const w = await world(t, { without: "paseo" });
      const before = await w.snapshot();
      change(w);
      const during = await w.snapshot();
      assert.deepEqual(shown(during), shown(before));
      assert.deepEqual(during.unavailable, []);
      const outage = outageOf(during, w.ids.orca);
      assert.match(outage?.reason ?? "", said);
      assert.ok(outage?.blocked && outage.since);
      assert.equal(outageOf(during, w.ids.both), undefined);
      const page = await w.get("projects/" + w.ids.orca);
      assert.equal(page.status, 200);
      assert.equal((await page.json()).tasks.length, 1);
      const refused = await w.post("launch", w.launchOf("orca"));
      assert.equal(refused.status, 502);
      assert.match((await refused.json()).error, said);
      assert.deepEqual(w.state.launched, []);
      // A restart does not start the minutes again.
      w.passMinutes();
      const again = await (await w.start()).snapshot();
      assert.match(again.unavailable?.[0].detail ?? "", said);
      assert.deepEqual(shown(again), ["both"]);
    });

  test("The log has the start and the end of a wrong answer, and no address", async (t) => {
    const w = await world(t, { without: "paseo" });
    memory.setOrigin(
      w.roots.orca,
      "https://robot:secret@github.com/example/orca.git",
    );
    const { projects } = await w.snapshot();
    assert.match(
      projects?.find((p) => p.id === w.ids.orca)?.outage?.reason ?? "",
      /address that is not on GitHub/,
    );
    await w.snapshot();
    memory.setOrigin(w.roots.orca, null);
    await w.snapshot();
    w.passMinutes();
    memory.setOrigin(w.roots.orca, "x");
    w.address("orca");
    await w.snapshot();
    await w.snapshot();
    const said = w.lines.map((line) => line.replace(/^\S+ /, "").trim());
    assert.equal(said.length, 2, w.lines.join(""));
    assert.equal(
      said[0],
      "Project · not the linked address · Git exit code 0, another address",
    );
    assert.match(
      said[1],
      /^Project · works again after 30\d s · Git exit code 0, an address on GitHub$/,
    );
    memory.setOrigin(w.roots.orca, null);
    await w.snapshot();
    assert.match(w.lines.at(-1)!, /Git exit code 2, no address$/m);
    assert.doesNotMatch(w.lines.join(""), /secret|robot|example/);
  });

  test("Nothing starts or is linked while Git cannot read the address", async (t) => {
    const w = await world(t);
    // The task then belongs to one project only.
    for (const sourceId of [w.roots.paseo, w.roots.both])
      assert.ok((await w.post("projects/remove", { sourceId })).ok);
    const { projectId: _, prompt: __, ...request } = w.launchOf("orca");
    const run = { ...request, type: "start", prompt: globalPrompt(request) };
    const link = {
      sourceId: w.roots.orca,
      tasks: { tracker: "asana", kind: "project", id: "200" },
      orchestrator: "orca",
      workspaceName: "New",
    };
    w.toggleGit("orca", true);
    for (const [path, body] of [
      ["action", run],
      ["projects", link],
    ] as const) {
      const refused = await w.post(path, body);
      assert.equal(refused.status, 502, path);
      assert.match(
        (await refused.json()).error,
        /^Git could not read the GitHub address/,
        path,
      );
    }
    assert.deepEqual(w.state.launched, []);
    w.toggleGit("orca", false);
    assert.equal((await w.post("action", run)).status, 200);
    assert.deepEqual(w.state.launched, [run.requestId]);
    const added = await w.post("projects", link);
    assert.equal(added.status, 200, await added.text());
  });

  test("After a restart, a project whose tool did not answer yet has its saved name", async (t) => {
    const w = await world(t);
    w.state.orca = "fails";
    const again = await w.start();
    const data = await again.snapshot();
    assert.deepEqual(shown(data), everyProject);
    const project = data.projects?.find((p) => p.id === w.ids.orca);
    assert.equal(project?.name, "Tasks 100");
    assert.match(project?.outage?.reason ?? "", /Orca/);
    assert.equal(project?.outage?.readAt, undefined);
    const page = await again.get("projects/" + w.ids.orca);
    assert.equal(page.status, 200);
    assert.equal((await page.json()).tasks.length, 1);
    // The tool that answers may not know everything about its own project either.
    assert.equal(outageOf(data, w.ids.paseo)?.blocked, false);
    // Nobody knows yet if the workspace is there.
    w.state.orca = "absent";
    const updating = await w.start();
    const absent = await updating.snapshot();
    assert.deepEqual(shown(absent), everyProject);
    assert.match(absent.errors.orca ?? "", /not found/);
    const stop = { type: "stop", id: "orca-orca" };
    assert.equal((await updating.post("action", stop)).status, 502);
    w.state.orca = "answers";
    assert.equal(outageOf(await again.snapshot(), w.ids.orca), undefined);
  });

  test("Nothing acts on what a tool said before it stopped answering", async (t) => {
    const w = await world(t, { without: "paseo" });
    assert.ok((await w.post("action", { type: "stop", id: "orca-orca" })).ok);
    const working = w.launchOf("orca");
    assert.equal((await w.post("launch", working)).status, 200);
    for (const failure of ["fails", "absent"] as const) {
      w.state.orca = failure;
      await w.snapshot();
      const launch = w.launchOf("orca");
      const finished = {
        ...{ agentId: "orca-orca", updatedAt: w.state.updatedAt },
        finished: true,
      };
      for (const [path, body] of [
        ["launch", launch],
        ["action", { type: "stop", id: "orca-orca" }],
        ["finished", finished],
        [
          "plans",
          {
            type: "create",
            request: launch,
            condition: { type: "task", id: "2" },
          },
        ],
      ] as const) {
        const refused = await w.post(path, body);
        assert.equal(refused.status, 502, path);
        assert.match((await refused.json()).error, /Orca/, path);
      }
      const start = await w.get(`projects/${w.ids.orca}/start`);
      assert.equal(start.status, 502);
    }
    assert.deepEqual(w.state.launched, [working.requestId]);
    assert.deepEqual(w.state.acted, ["orca-orca"]);
    // The other tool still works in the project that both know.
    assert.equal(
      (await w.post("launch", w.launchOf("both", "paseo"))).status,
      200,
    );
    assert.equal((await w.post("launch", w.launchOf("both"))).status, 409);
  });

  test("A project can be removed while a tool does not answer", async (t) => {
    const w = await world(t);
    w.state.orca = "fails";
    const listed = async () =>
      ((await w.snapshot()).sources ?? []).map((s) => s.id);
    assert.equal((await listed()).length, 3);
    // Orca alone knows this one.
    const removal = { sourceId: w.roots.orca };
    assert.equal((await w.post("projects/remove", removal)).status, 200);
    assert.deepEqual(shown(await w.snapshot()), ["both", "paseo"]);
    assert.deepEqual(
      (await listed()).sort(),
      [w.roots.both, w.roots.paseo].sort(),
    );
  });

  test("A project that no tool lists stays, and says if a tool is silent", async (t) => {
    const w = await world(t, { without: "paseo" });
    const sourceOf = (data: Snapshot) =>
      data.sources?.find((s) => s.id === w.roots.orca);
    const project = { id: w.roots.orca, repository: "example/orca" };
    assert.equal(sourceOf(await w.snapshot())?.name, "orca");
    w.state.orca = "fails";
    // Also when Ducky starts again, and nothing remembers the last answer.
    for (const ducky of [w, await w.start()]) {
      await ducky.snapshot();
      const { outage, ...silent } = sourceOf(await ducky.snapshot())!;
      assert.match(outage?.reason ?? "", /^Orca did not answer/);
      assert.ok(outage?.blocked);
      assert.deepEqual(silent.orchestrators, []);
      assert.equal(silent.repository, project.repository);
    }
    w.state.orca = "answers";
    w.known.orca = ["both"];
    const data = await w.settled();
    assert.deepEqual(sourceOf(data), {
      ...{ ...project, name: "orca", orchestrators: [] },
      ...{ workspaceCount: 0, workspaces: [] },
    });
    assert.deepEqual(
      data.unavailable?.map((p) => [p.id, p.sourceId, p.reason]),
      [[w.ids.orca, w.roots.orca, "workspace"]],
    );
    // Every page still works with it.
    for (const path of ["worktrees", "projects/" + w.ids.both])
      assert.equal((await w.get(path)).status, 200, path);
    await w.observe();
  });

  test("A project is unavailable only when the answer is certain, with its reason", async (t) => {
    const w = await world(t, { without: "paseo" });
    const reasonOf = async (name: keyof typeof w.ids) => {
      const data = await w.settled();
      assert.ok(!data.projects?.some((p) => p.id === w.ids[name]));
      const page = await w.get("projects/" + w.ids[name]);
      assert.equal(page.status, 404);
      const gone = data.unavailable?.find((p) => p.id === w.ids[name]);
      // The linked one, whatever Git says now.
      assert.equal(gone?.repository, "example/" + name);
      return gone.reason;
    };
    w.state.ambiguous = "orca";
    assert.equal(await reasonOf("orca"), "name");
    w.state.ambiguous = undefined;
    w.state.removed = "orca";
    assert.equal(await reasonOf("orca"), "workspace");
    // Paseo could know the workspace.
    w.state.paseo = "fails";
    await w.snapshot();
    const during = await w.snapshot();
    assert.deepEqual(shown(during), ["both", "orca"]);
    assert.match(outageOf(during, w.ids.orca)?.reason ?? "", /Paseo/);
    w.state.paseo = "answers";
    w.state.removed = undefined;

    w.address("moved");
    assert.equal(await reasonOf("orca"), "repository");
    memory.setOrigin(w.roots.orca, null);
    assert.equal(await reasonOf("orca"), "repository");
    memory.setOrigin(w.roots.orca, "x");
    w.address("orca");
    assert.deepEqual(shown(await w.snapshot()), ["both", "orca"]);

    const removal = { sourceId: w.roots.orca };
    assert.ok((await w.post("projects/remove", removal)).ok);
    assert.equal(await reasonOf("orca"), "removed");
    assert.equal((await w.get("projects/" + crypto.randomUUID())).status, 404);
  });

  test("The star of a silent or an unavailable project stays, and can change", async (t) => {
    const w = await world(t, { without: "paseo" });
    const starred = async () => (await w.snapshot()).starred;
    const star = async (starred: boolean) => {
      const request = { projectId: w.ids.orca, starred };
      assert.equal((await w.post("stars", request)).status, 200);
    };
    await star(true);
    w.state.orca = "fails";
    await w.snapshot();
    assert.ok(outageOf(await w.snapshot(), w.ids.orca));
    assert.deepEqual(await starred(), [w.ids.orca]);
    await star(false);
    assert.deepEqual(await starred(), []);
    await star(true);
    w.state.orca = "answers";
    w.state.removed = "orca";
    assert.equal((await w.settled()).unavailable?.[0].id, w.ids.orca);
    assert.deepEqual(await starred(), [w.ids.orca]);
    await star(false);
    assert.deepEqual(await starred(), []);
    await star(true);
    w.state.removed = undefined;
    const back = await w.snapshot();
    assert.deepEqual(shown(back), ["both", "orca"]);
    assert.deepEqual(back.starred, [w.ids.orca]);
  });

  test("A project linked after the last answer of its tool stays when it fails once", async (t) => {
    const w = await world(t);
    // The last answer that the page got does not have the workspace.
    w.state.removed = "orca";
    assert.deepEqual(shown(await w.settled()), ["both", "paseo"]);
    w.state.removed = undefined;
    const linked = await w.post("projects", {
      sourceId: w.roots.orca,
      workspaceId: w.roots.orca,
      tasks: { tracker: "asana", kind: "project", id: "100" },
    });
    assert.equal(linked.status, 200);
    w.state.orca = "fails";
    const once = await w.work();
    // Nothing of the new one is at work yet, so only what Ducky knows names it.
    const known = (await (await w.get("known")).json()) as Snapshot;
    assert.deepEqual(shown(known), everyProject);
    assert.deepEqual(once.unavailable, []);
    const during = await w.snapshot();
    assert.deepEqual(shown(during), everyProject);
    assert.match(outageOf(during, w.ids.orca)?.reason ?? "", /Orca/);
    assert.equal((await w.get("projects/" + w.ids.orca)).status, 200);
  });

  test("A tool that was never installed hides nothing", async (t) => {
    const w = await world(t, { orca: "absent" });
    const before = await w.work();
    assert.deepEqual(before.errors, {});
    assert.deepEqual(shown(before), ["both", "paseo"]);
    w.state.removed = "paseo";
    const { unavailable } = await w.settled();
    assert.deepEqual(
      unavailable?.map((p) => [p.id, p.reason]),
      [[w.ids.paseo, "workspace"]],
    );
  });

  test("A tool that stops and answers again is no news, and changes no launch", async (t) => {
    const w = await world(t, { without: "paseo" });
    const launch = w.launchOf("orca");
    assert.equal((await w.post("launch", launch)).status, 200);
    const records = async () =>
      (await w.snapshot()).assignments?.map((a) => [a.requestId, a.status]);
    const before = await records();
    await w.observe();
    Object.assign(w.state, {
      status: "done",
      updatedAt: new Date(Date.now() + 1000).toISOString(),
    });
    await w.observe();
    const news = (await w.snapshot()).activity;
    assert.ok(news?.length);
    let ducky: Pick<typeof w, "observe" | "snapshot"> = w;
    for (const failure of ["fails", "absent"] as const) {
      // Also when Ducky starts again before the tool answers.
      for (const restarted of [false, true]) {
        w.state.orca = failure;
        if (restarted) ducky = await w.start();
        await ducky.observe();
        await ducky.observe();
        w.state.orca = "answers";
        await ducky.observe();
        assert.deepEqual((await ducky.snapshot()).activity, news);
      }
    }
    w.toggleGit("orca", true);
    await ducky.observe();
    w.toggleGit("orca", false);
    await ducky.observe();
    assert.deepEqual((await ducky.snapshot()).activity, news);
    assert.deepEqual(await records(), before);
  });
});
