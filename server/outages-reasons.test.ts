import "../testing/setup.ts";
import { folder } from "../testing/folder.ts";
import { withWorkbench } from "./harness.fixture.ts";
import { comparing } from "./bug-tests.fixture.ts";
import { farWorld } from "./computers/world.fixture.ts";
import { judges, judging } from "./completions.fixture.ts";
import {
  bearer,
  commandName,
  everything,
  inCompass,
  inGarden,
  withOwnJobs,
  inLesson,
  inWork,
  outside,
  says,
  type Scene,
} from "./outages.fixture.ts";
import { inTeamLesson } from "./team-lessons.fixture.ts";
import { link } from "./prepared.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import { test, type TestContext } from "node:test";
import { diskHere } from "./computers/disk.ts";
import assert from "node:assert/strict";
import { once } from "node:events";
import { cpSync } from "node:fs";
import { request, type IncomingMessage } from "node:http";
import { type AddressInfo } from "node:net";
import { basename, dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { buffer } from "node:stream/consumers";
import { approving, readers, studio } from "./designs.fixture.ts";
import { checkers, checking, keyOf } from "./final.fixture.ts";
import { found, inFix, inReview } from "./local.fixture.ts";
import { png } from "./images.fixture.ts";
import { claudeLine, recordHome } from "./records.fixture.ts";
import { openRecords } from "./records.ts";
import { type Route } from "./route.ts";
import { createDucky } from "./server.ts";
import { type Services } from "./services.ts";
import { withServices } from "../shared/services.ts";
import { sourcesOf } from "./sources/sources.fixture.ts";
import { openDevices } from "./storage/devices.ts";
import { openScreenshots } from "./storage/screenshots.ts";
import { splitWorld } from "./splits.fixture.ts";
import { looking, looks } from "./unblock.fixture.ts";
import { uuid } from "./workflows.fixture.ts";

const phone = "https://ducky.example.com";

// A task in its final check, in a repository that also has tasks in Asana.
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
  const [other] = link(w.dbPath, [
    withServices({
      ...{ name: "Tasks", repository: "example/app", sourceId: w.root },
      ...{ workspaceId: join(w.trees, requestId), workspaceName: "New" },
      tasks: { tracker: "asana", kind: "project", id: "70" },
    }),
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
  w.services.records = openRecords(diskHere, home.home);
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
  const [task, root] = [taskId!, w.root].map(encodeURIComponent);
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
      ["/api/computers", "/api/computers"],
      ["/api/costs/project", "/api/costs/project?" + about],
      ["/api/costs/task", `/api/costs/task?${about}&task=${task}`],
      ["/api/devices", "/api/devices"],
      ["/api/events", "/api/events?" + about],
      ["/api/folder", "/api/folder?path=" + root],
      ["/api/folder/commenter", "/api/folder/commenter?path=" + root],
      ["/api/folders", "/api/folders"],
      ["/api/here", "/api/here?folder=" + root],
      ["/api/history", `/api/history?of=${task}`],
      ["/api/merge", "/api/merge?url=" + encodeURIComponent(url)],
      ["/api/models", "/api/models?" + tool],
      [
        "/api/notifications",
        "/api/notifications",
        { cookie: "__Host-ducky=" + token, host: new URL(phone).host },
      ],
      [
        "/api/outside",
        "/api/outside?task=" + encodeURIComponent("example/app#6"),
      ],
      ["/api/projects/:id", mine],
      ["/api/projects/:id", theirs],
      ["/api/projects/:id/author", mine + "/author?pr=7"],
      ["/api/projects/:id/commenter", mine + "/commenter"],
      ["/api/projects/:id/merged", mine + "/merged"],
      ["/api/projects/:id/pulls", mine + "/pulls"],
      ["/api/known", "/api/known"],
      ["/api/projects/:id/start", mine + "/start"],
      ["/api/projects/:id/tasks/:task", `${mine}/tasks/${task}`],
      ["/api/projects/:id/tasks/:task", theirs + "/tasks/42"],
      [
        "/api/projects/:id/worktree",
        mine + "/worktree?pr=7&orchestrator=paseo",
      ],
      ["/api/projects/:id/worktrees", mine + "/worktrees"],
      ["/api/quotas", "/api/quotas"],
      ["/api/relay", "/api/relay"],
      ["/api/results/suspects", `/api/results/suspects?${about}&pull=7`],
      ["/api/screenshots/:id", "/api/screenshots/" + image],
      everything,
      ["/api/talk", "/api/talk", talk],
      ["/api/talk/answers/:agent", "/api/talk/answers/" + agent, talk],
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

// The Assistant reads a big task, for a proposal to split it.
async function inSplit(t: TestContext): Promise<Scene> {
  const s = await splitWorld(t);
  await s.refine();
  const { prompt } = s.launchOf(await s.current())!;
  const key = bearer(keyOf(prompt));
  return { w: s.w, asked: [["/api/split", "/api/split", key], everything] };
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
  const fixes = ["/api/fixes", "/api/fixes", bearer(l.fixKey())] as const;
  const stacks = ["/api/stacks", "/api/stacks?sourceId=" + l.root] as const;
  return { w: l, asked: [[...fixes], [...stacks], everything] };
}

// The project runs on another computer, whose accounts are not those of the bots.
async function onComputer(t: TestContext): Promise<Scene> {
  const { computer, w } = await farWorld(t);
  const about = `computer=${computer}&orchestrator=paseo&provider=codex&account=codex`;
  await withWorkbench(w);
  const use = `sourceId=${encodeURIComponent(w.root)}&profile=auto`;
  return {
    w,
    asked: [
      ["/api/harness/check", `/api/harness/check?${use}&${about}`],
      ["/api/harness/plugins", "/api/harness/plugins"],
      ["/api/accounts", "/api/accounts?" + about],
      ["/api/setups", "/api/setups?" + about],
      ["/api/stand-ins", "/api/stand-ins?" + about],
    ],
  };
}

// An agent compares what a reviewer found with the known bugs.
async function inBugTest(t: TestContext): Promise<Scene> {
  const { b, path } = await comparing(t);
  return {
    w: b.w,
    asked: [
      ["/api/bug-tests", path],
      ["/api/comparison", "/api/comparison", bearer(b.key())],
    ],
  };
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
  ...{
    inFinalCheck,
    inPlan,
    inDesign,
    inApproval,
    inSplit,
    inLesson,
    inTeamLesson,
    inCompass,
  },
  ...{
    inBugTest,
    inLocalReview,
    inLocalFix,
    inResultCheck,
    inGarden,
    withOwnJobs,
    onComputer,
    inWork,
  },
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
          // Not a kept connection: the server may have just closed it.
          const agent = false;
          const to = { port, host: "127.0.0.1", path, headers, agent };
          const sent = request(to);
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
          // The requests at these places, in their order.
          async read(places = [...scene.asked.keys()]) {
            const answers = [];
            for (const i of places) {
              const [, path, headers] = scene.asked[i];
              answers.push({ i, ...(await get(path, headers)) });
            }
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
      const look = ({ i, body }: (typeof before)[number]) => {
        const known = new Set(reasonsIn(before[i].body));
        return {
          // The pages of the projects compare the pull requests and say why they cannot.
          // The tasks at work only show what was last found.
          gone: lost(before[i].body, body).filter(
            (part) =>
              scene.asked[i][1] !== "/api/snapshot" || part !== ".overlaps",
          ),
          isExplained: reasonsIn(body).some((reason) => !known.has(reason)),
        };
      };
      const compare = (name: string, after: typeof before) => {
        for (const answer of after) {
          const { gone, isExplained } = look(answer);
          if (answer.status === 200 && !gone.length) continue;
          if (!isExplained)
            silent.push(
              `${name} · ${scene.asked[answer.i][1]} · ${gone.join(" ")}`,
            );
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
          .all()
          .map(({ name }) => String(name));
        // A request that misses nothing without several tables misses nothing without one
        // of them. The others are asked again with half of these tables, down to one.
        const hide = async (names: string[], places?: number[]) => {
          for (const name of names)
            db.exec(`ALTER TABLE ${name} RENAME TO away_${name}`);
          const after = await works.read(places);
          for (const name of names)
            db.exec(`ALTER TABLE away_${name} RENAME TO ${name}`);
          if (names.length === 1) return compare("table " + names[0], after);
          const again = after
            .filter((answer) => {
              const { gone, isExplained } = look(answer);
              return answer.status !== 200 || gone.length || isExplained;
            })
            .map(({ i }) => i);
          if (!again.length) return;
          const half = Math.ceil(names.length / 2);
          await hide(names.slice(0, half), again);
          await hide(names.slice(half), again);
        };
        // The other scenes have few requests, and gain nothing.
        const size = name === "inFinalCheck" ? 16 : 1;
        for (let from = 0; from < tables.length; from += size)
          await hide(tables.slice(from, from + size));
        db.close();
      }
      assert.deepEqual(silent, []);
    });
  // A new route needs a line in a scene.
  const reads = routes.filter((r) => r.method === "GET").map((r) => r.path);
  assert.deepEqual([...asked].sort(), reads.sort());
});
