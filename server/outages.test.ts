import "../testing/setup.ts";
import { folder } from "../testing/folder.ts";
import { judges, judging } from "./completions.fixture.ts";
import { fakeServices } from "./services.fixture.ts";
import { link } from "./prepared.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import { describe, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { cpSync, renameSync } from "node:fs";
import { request, type IncomingMessage } from "node:http";
import { type AddressInfo } from "node:net";
import { basename, dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { buffer } from "node:stream/consumers";
import { globalPrompt, launchPrompt } from "../shared/launch.ts";
import { type Bot } from "../shared/schema/bots.ts";
import { type LaunchRequest } from "../shared/schema/launch.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { type OrchestratorId } from "../shared/schema/tools.ts";
import { approving, readers, studio } from "./designs.fixture.ts";
import { checkers, checking, keyOf } from "./final.fixture.ts";
import { found, inFix, inReview } from "./local.fixture.ts";
import { png } from "./images.fixture.ts";
import {
  type InventoryAgent,
  type Orchestrator,
} from "./orchestrators/index.ts";
import { type Message } from "./push.ts";
import { claudeLine, recordHome } from "./records.fixture.ts";
import { openRecords } from "./records.ts";
import { type Route } from "./route.ts";
import { createDucky } from "./server.ts";
import { type Services } from "./services.ts";
import { questionOf } from "../services/github/github.fixture.ts";
import { hub } from "../services/github/hub.fixture.ts";
import { createFailureLog } from "./sources/problems.ts";
import { withServices } from "../shared/services.ts";
import { type Read } from "./sources/run.ts";
import { sourcesOf } from "./sources/sources.fixture.ts";
import { openDevices } from "./storage/devices.ts";
import { openScreenshots } from "./storage/screenshots.ts";
import { looking, looks } from "./unblock.fixture.ts";
import {
  thread,
  uuid,
  world as workflows,
  type World as Work,
} from "./workflows.fixture.ts";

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
    models: async () => [],
    createWorkspace: async () => ({ id: "/ducky-test/new", name: "New" }),
    async launch(_source, _base, _branch, request) {
      state.launched.push(request.requestId);
      return { agentId: "new", workspaceId: "/ducky-test/new" };
    },
    launchIn: async () => ({ agentId: "new" }),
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
    failures: createFailureLog((line) => lines.push(line)),
    dbPath: join(folder("outages"), "projects.sqlite"),
    orchestrators: [tool("orca"), tool("paseo")],
    readSources: async () => ({ ...sources, issues: [] }),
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
    const snapshot = async (): Promise<Snapshot> =>
      (await get("snapshot")).json();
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
    return { get, post, snapshot, observe, close: () => local.close() };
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
        issues: [],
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
        w.state[tool] = failure;
        // One failure says nothing yet, and hides nothing.
        const once = await w.snapshot();
        assert.deepEqual(untimed(once), untimed(before));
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
    assert.deepEqual(await listed(), [w.roots.both, w.roots.paseo].sort());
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
      ...{ workspaceCount: 0, workspaces: [], canStart: false },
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
    const once = await w.snapshot();
    assert.deepEqual(shown(once), everyProject);
    assert.deepEqual(once.unavailable, []);
    const during = await w.snapshot();
    assert.deepEqual(shown(during), everyProject);
    assert.match(outageOf(during, w.ids.orca)?.reason ?? "", /Orca/);
    assert.equal((await w.get("projects/" + w.ids.orca)).status, 200);
  });

  test("A tool that was never installed hides nothing", async (t) => {
    const w = await world(t, { orca: "absent" });
    const before = await w.snapshot();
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

type Commented = { pullRequest: { reviewThreads: { nodes: object[] } } };

// What Asana, GitHub and Play Console answer about a task at work.
function outside({ state }: Pick<Work, "state">): Read {
  const github = hub();
  github.add("example/app", 3, 6);
  if (state.pull) {
    const { branch, headRefOid, number, url } = state.pull;
    github.open("example/app", branch, headRefOid!);
    const [pull] = github.repository("example/app").pulls;
    Object.assign(pull, { number, url, body: "Closes #1" });
  }
  const workspace = { gid: "1", name: "example" };
  const project = { gid: "70", name: "Tasks" };
  const task = {
    ...{ gid: "42", name: "Task", assignee: { gid: "9" } },
    permalink_url: "https://app.asana.com/0/70/42",
    projects: [project],
  };
  const at = new Date().toISOString();
  return async (command, args, heard) => {
    if (questionOf(args) === "Merged") {
      const file = { path: "a.ts", changeType: "ADDED" };
      const files = { nodes: [{ ...file, additions: 1, deletions: 0 }] };
      const nodes = [{ number: 3, mergedAt: at, changedFiles: 1, files }];
      return { data: { repository: { pullRequests: { nodes } } } };
    }
    if (command === "gh") {
      const answer = await github.run(command, args, heard);
      if (questionOf(args) === "Findings") {
        const { data } = answer as { data: { repository: Commented } };
        const comment = { fullDatabaseId: 1, createdAt: at, body: "Look. 🤖" };
        const nodes = [{ ...comment, viewerDidAuthor: true }];
        data.repository.pullRequest.reviewThreads.nodes = [
          { isResolved: false, comments: { totalCount: 1, nodes } },
        ];
      }
      return answer;
    }
    if (command === "uv") {
      const type = args.includes("ANR") ? "ANR" : "CRASH";
      const issue = args.find((arg) => arg.startsWith("--issue="))?.slice(8);
      return issue
        ? { type, issue, reports: [{ frames: ["Main"] }] }
        : { type, issues: [{ id: type }] };
    }
    const [what, how] = args;
    if (what === "workspaces") return { data: [workspace] };
    if (what === "users") return { data: { gid: "9" } };
    if (what === "typeahead") return { data: [project] };
    const one = what === "projects" ? project : task;
    return { data: how === "get" ? { ...one, workspace } : [one] };
  };
}

// The name of a command, such as "gh Pulls" or "asana-agent tasks list".
const commandName = (command: string, args: string[]) =>
  [
    command.split("/").at(-1),
    ...(command === "uv"
      ? [args[args.indexOf("--type") + 1], args.at(-1)!.split("=")[0]]
      : [questionOf(args) ?? args.slice(0, 2)].flat()),
  ].join(" ");

// What each route is asked. The key is the one of an agent, or the cookie of a device.
type Asked = [route: string, path: string, headers?: Record<string, string>];

type Scene = { w: Pick<Work, "dbPath" | "services" | "state">; asked: Asked[] };

const bearer = (key: string) => ({ authorization: "Bearer " + key });

const everything: Asked = ["/api/snapshot", "/api/snapshot"];

// A task in its final check, in a repository that also has tasks in Asana and an app.
async function inFinalCheck(t: TestContext): Promise<Scene> {
  const w = await checking(t);
  const at = new Date().toISOString();
  const { requestId, taskId } = w.request;
  const { headRefOid, url } = w.state.pull!;
  const image = crypto.randomUUID();
  const images = openScreenshots(w.dbPath);
  const after = { src: "/api/screenshots/" + image, width: 4, height: 3 };
  images.save(
    {
      ...{ requestId, version: "1" },
      record: {
        ...{ url, commit: headRefOid!, outdated: false, takenAt: at },
        pairs: [{ title: "Home", size: "wide", after }],
      },
    },
    new Map([[image, { type: "image/png", content: png() }]]),
  );
  images.close();
  const app = "com.example.app";
  const [other] = link(w.dbPath, [
    withServices(
      {
        ...{ name: "Tasks", repository: "example/app", sourceId: w.root },
        ...{ workspaceId: join(w.trees, requestId), workspaceName: "New" },
        tasks: { tracker: "asana", kind: "project", id: "70" },
      },
      { crashes: { app } },
    ),
  ]);
  const devices = openDevices(w.dbPath);
  const token = devices.pair(devices.offer().key, "Phone");
  devices.close();
  // Git in memory does not know which lines a change takes away.
  const landed = memory.commitOn(w.root, "origin/main", "Add the tabs (#3)");
  memory.setRef(w.root, "refs/remotes/origin/main", landed);
  w.services.git = {
    ...w.services.git,
    replacedIn: async () => new Map([["tabs.ts", ["1,1"]]]),
    blame: async () => [landed],
  };
  // Each agent wrote one message.
  const home = recordHome();
  w.services.records = openRecords(home.home);
  for (const { id } of w.state.agents)
    home.add(home.claude(id), claudeLine({ output: 9 }));
  w.services.orchestrators.find((o) => o.id === w.tool)!.records = async (
    ids,
  ) => ids.map((id) => ({ agentId: id, provider: "claude", sessions: [id] }));
  w.state.quotas.paseo = [
    {
      ...{ provider: "codex", account: "codex", at },
      windows: [{ kind: "week", used: 5 }],
    },
  ];
  const agent = w.agent(requestId);
  w.state.answers[agent] = "Done.";
  const [{ prompt }] = checkers(w);
  const key = bearer(keyOf(prompt));
  // The key of the conversation comes first in its messages.
  const talk = bearer(/Bearer ([\w-]{43})"/.exec(prompt)![1]);
  const task = encodeURIComponent(taskId!);
  const root = encodeURIComponent(w.root);
  const [mine, theirs] = [w.project, other].map((p) => "/api/projects/" + p.id);
  const about = "project=" + w.project.id;
  const tool = "orchestrator=paseo&provider=codex";
  return {
    w,
    asked: [
      // First, because it only shows what the others noted.
      ["/api/results", "/api/results?" + about],
      ["/api/accounts", `/api/accounts?${tool}&run=${task}`],
      ["/api/answer", "/api/answer?id=" + agent],
      ["/api/task-lists", "/api/task-lists?tracker=asana&q=Tasks"],
      ["/api/task-places", "/api/task-places?tracker=asana"],
      ["/api/changes", "/api/changes?id=" + agent],
      ["/api/check", "/api/check", key],
      ["/api/check/screenshots/:id", "/api/check/screenshots/" + image, key],
      ["/api/costs/project", "/api/costs/project?" + about],
      ["/api/costs/task", `/api/costs/task?${about}&task=${task}`],
      ["/api/devices", "/api/devices"],
      ["/api/folder", "/api/folder?path=" + root],
      ["/api/folder/commenter", "/api/folder/commenter?path=" + root],
      ["/api/folders", "/api/folders"],
      ["/api/merge", "/api/merge?url=" + encodeURIComponent(url)],
      ["/api/models", "/api/models?" + tool],
      [
        "/api/notifications",
        "/api/notifications",
        { cookie: "__Host-ducky=" + token, host: new URL(phone).host },
      ],
      ["/api/projects/:id", mine],
      ["/api/projects/:id", theirs],
      ["/api/projects/:id/author", mine + "/author?pr=7"],
      ["/api/projects/:id/commenter", mine + "/commenter"],
      ["/api/projects/:id/merged", mine + "/merged"],
      ["/api/projects/:id/start", mine + "/start"],
      ["/api/projects/:id/tasks/:task", `${mine}/tasks/${task}`],
      ["/api/projects/:id/tasks/:task", theirs + "/tasks/42"],
      [
        "/api/projects/:id/worktree",
        mine + "/worktree?pr=7&orchestrator=paseo",
      ],
      ["/api/projects/:id/worktrees", mine + "/worktrees"],
      ["/api/quotas", "/api/quotas"],
      ["/api/results/suspects", `/api/results/suspects?${about}&pull=7`],
      ["/api/screenshots/:id", "/api/screenshots/" + image],
      everything,
      ["/api/talk", "/api/talk", talk],
      ["/api/talk/answers/:agent", "/api/talk/answers/" + agent, talk],
      ["/api/trace", "/api/trace?id=CRASH&app=" + app],
      ["/api/update", "/api/update"],
      ["/api/worktrees", "/api/worktrees"],
      ["/api/worktrees/check", "/api/worktrees/check"],
      ["/api/worktrees/run", "/api/worktrees/run"],
      ["/api/worktrees/sizes", "/api/worktrees/sizes"],
    ],
  };
}

// The Chief of Staff leads a plan, and looks at a blocked agent.
async function inPlan(t: TestContext): Promise<Scene> {
  const { key, w } = await looking(t);
  const [{ id }] = (await w.read()).roadmaps!;
  return {
    w,
    asked: [
      ["/api/blocked", "/api/blocked", bearer(keyOf(looks(w)[0].prompt))],
      ["/api/lead", "/api/lead", bearer(key)],
      ["/api/roadmaps/:id/prompts", `/api/roadmaps/${id}/prompts`],
      everything,
    ],
  };
}

// A design waits for the owner.
async function inDesign(t: TestContext): Promise<Scene> {
  const s = await studio(t);
  await s.designed();
  const path = "/api/designs/" + s.ids.design;
  return { w: s, asked: [["/api/designs/:id", path], everything] };
}

// The Chief of Staff reads a design.
async function inApproval(t: TestContext): Promise<Scene> {
  const s = await approving(t);
  await s.reading();
  const key = bearer(keyOf(readers(s)[0].prompt));
  return {
    w: s,
    asked: [["/api/design-check", "/api/design-check", key], everything],
  };
}

// An agent learns from the reviews.
async function inLesson(t: TestContext): Promise<Scene> {
  const w = await workflows(t);
  const mergedAt = new Date().toISOString();
  w.services.readMergedTimes = async () =>
    [200, 201, 202].map((number) => ({ number, mergedAt }));
  w.services.readFindings = async () => ({
    head: "",
    threads: [thread(1, { at: mergedAt, resolved: true, fix: "a".repeat(7) })],
  });
  const teacher: Bot = {
    ...{ ...w.bots[0], id: uuid(40), name: "Mole", kind: "assistant" },
  };
  for (const [path, body] of [
    ["bots", { type: "save", bots: [teacher] }],
    ["lessons", { type: "learn", projectId: w.project.id }],
  ] as const) {
    const answer = await w.post(path, body);
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
  }
  const [, key] = /Bearer ([\w-]{43})"/.exec(w.state.started.at(-1)!.prompt)!;
  return {
    w,
    asked: [["/api/lesson", "/api/lesson", bearer(key)], everything],
  };
}

// A reviewer reads the work before its pull request, and another one sent a finding.
async function inLocalReview(t: TestContext): Promise<Scene> {
  const l = await inReview(t, { settings: { review: [uuid(2), uuid(5)] } });
  await l.reviews([found("The list is empty.")]);
  const key = bearer(await l.reviewKey(1));
  const path = `/api/workflows/${l.request.requestId}/findings`;
  return {
    w: l,
    asked: [
      ["/api/review", "/api/review", key],
      ["/api/workflows/:id/findings", path],
      everything,
    ],
  };
}

// The author fixes what a reviewer found there.
async function inLocalFix(t: TestContext): Promise<Scene> {
  const l = await inFix(t);
  const key = bearer(l.fixKey());
  return { w: l, asked: [["/api/fixes", "/api/fixes", key], everything] };
}

// The Chief of Staff checks what an agent found.
async function inResultCheck(t: TestContext): Promise<Scene> {
  const w = await judging(t);
  const key = bearer(keyOf(judges(w)[0].prompt));
  const [{ id }] = (await w.read()).completions!;
  return {
    w,
    asked: [
      ["/api/completions", "/api/completions?id=" + id],
      ["/api/judge", "/api/judge", key],
      everything,
    ],
  };
}

// Where an answer gives a reason.
const says = /^(errors?|note|notRead|partial|problem|reason)$/;

// Where an answer has a shorter list than before, or nothing in its place.
function lost(before: unknown, after: unknown, at = ""): string[] {
  if (Array.isArray(before)) {
    if (!Array.isArray(after) || after.length < before.length) return [at];
    return before.flatMap((part, i) => lost(part, after[i], at + "." + i));
  }
  if (!before || typeof before !== "object") return [];
  if (!after || typeof after !== "object") return [at];
  return Object.entries(before).flatMap(([key, part]) =>
    says.test(key)
      ? []
      : lost(part, (after as Record<string, unknown>)[key], at + "." + key),
  );
}

// What an answer says about what it lacks.
const reasonsIn = (value: unknown, isReason = false): string[] =>
  value && typeof value === "object"
    ? Object.entries(value).flatMap(([key, part]) =>
        reasonsIn(part, isReason || says.test(key)),
      )
    : isReason && value
      ? [String(value)]
      : [];

const scenes = {
  ...{ inFinalCheck, inPlan, inDesign, inApproval, inLesson },
  ...{ inLocalReview, inLocalFix, inResultCheck },
};

test("An answer says why something is missing when a source, a tool or a store fails", async (t) => {
  const asked = new Set<string>();
  let routes: Route[] = [];
  for (const [name, open] of Object.entries(scenes))
    await t.test(name, async (t) => {
      const scene = await open(t);
      const { services } = scene.w;
      const run = outside(scene.w);
      // What was used, and the one that fails now.
      const used = new Set<string>();
      let down: string | undefined;
      const use = (name: string) => {
        used.add(name);
        if (name === down) throw Error("private");
      };
      const { readMergeFacts, readPublished } = services;
      const watched = (): Services => ({
        ...services,
        ...sourcesOf(async (command, args, heard) => {
          use(commandName(command, args));
          return run(command, args, heard);
        }),
        async readMergeFacts(...about) {
          use("gh MergeFacts");
          return readMergeFacts(...about);
        },
        async readPublished(...about) {
          use("gh Published");
          return readPublished(...about);
        },
        orchestrators: services.orchestrators.map(
          (tool) =>
            new Proxy(tool, {
              get(_, key) {
                const part: unknown = Reflect.get(tool, key);
                if (typeof part !== "function") return part;
                return async (...args: unknown[]) => {
                  use(`${tool.id} ${String(key)}`);
                  return part.apply(tool, args);
                };
              },
            }),
        ),
      });
      // Each one starts without what another one read.
      async function start() {
        const place = folder("outage");
        cpSync(dirname(scene.w.dbPath), place, { recursive: true });
        const dbPath = join(place, basename(scene.w.dbPath));
        const ducky = createDucky({ ...watched(), dbPath }, phone);
        const { local, remote } = ducky;
        for (const server of [local, remote!]) {
          server.listen(0, "127.0.0.1");
          await once(server, "listening");
        }
        const get = async (path: string, headers = {}) => {
          const server = "host" in headers ? remote! : local;
          const { port } = server.address() as AddressInfo;
          const sent = request({ port, host: "127.0.0.1", path, headers });
          sent.end();
          const [response] = (await once(sent, "response")) as [
            IncomingMessage,
          ];
          const content = await buffer(response);
          const type = response.headers["content-type"];
          return {
            status: response.statusCode!,
            body: (type === "application/json"
              ? JSON.parse(String(content))
              : content.length) as unknown,
          };
        };
        return {
          ...{ dbPath, routes: ducky.routes, close: () => local.close() },
          async read() {
            const answers = [];
            for (const [, path, headers] of scene.asked)
              answers.push(await get(path, headers));
            return answers;
          },
        };
      }

      const works = await start();
      t.after(works.close);
      const before = await works.read();
      routes = works.routes;
      for (const [i, [route]] of scene.asked.entries()) {
        asked.add(route);
        const { body, status } = before[i];
        assert.equal(status, 200, `${route} ${JSON.stringify(body)}`);
      }
      const silent: string[] = [];
      const compare = (name: string, after: typeof before) => {
        for (const [i, { body, status }] of after.entries()) {
          const known = new Set(reasonsIn(before[i].body));
          const gone = lost(before[i].body, body);
          if (status === 200 && !gone.length) continue;
          if (!reasonsIn(body).some((reason) => !known.has(reason)))
            silent.push(`${name} · ${scene.asked[i][1]} · ${gone.join(" ")}`);
        }
      };

      for (const name of [...used]) {
        down = name;
        const ducky = await start();
        compare(name, await ducky.read());
        ducky.close();
      }
      down = undefined;
      for (const file of [
        works.dbPath,
        works.dbPath.replace(".sqlite", "-screenshots.sqlite"),
      ]) {
        const db = new DatabaseSync(file);
        const tables = db
          .prepare(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'",
          )
          .all();
        for (const { name } of tables) {
          db.exec(`ALTER TABLE ${name} RENAME TO away`);
          compare("table " + name, await works.read());
          db.exec(`ALTER TABLE away RENAME TO ${name}`);
        }
        db.close();
      }
      assert.deepEqual(silent, []);
    });
  // A new route needs a line in a scene.
  const reads = routes.filter((r) => r.method === "GET").map((r) => r.path);
  assert.deepEqual([...asked].sort(), reads.sort());
});
