import "../testing/setup.ts";
import { bearer, everything, type Scene } from "./outages.fixture.ts";
import { link } from "./prepared.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import { test, type TestContext } from "node:test";
import { diskHere } from "./computers/disk.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { checkers, checking, keyOf } from "./final.fixture.ts";
import { png } from "./images.fixture.ts";
import { claudeLine, recordHome } from "./records.fixture.ts";
import { openRecords } from "./records.ts";
import { setupPart } from "../shared/schema/setup.ts";
import { withServices } from "../shared/services.ts";
import { openDevices } from "./storage/devices.ts";
import { openScreenshots } from "./storage/screenshots.ts";
import { explains, routesOf, phone } from "./outages-reasons.fixture.ts";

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
      ["/api/actions", "/api/actions"],
      ["/api/answer", "/api/answer?id=" + agent],
      ["/api/task-lists", "/api/task-lists?tracker=asana&q=Tasks"],
      ["/api/task-places", "/api/task-places?tracker=asana"],
      ["/api/changes", "/api/changes?id=" + agent],
      ["/api/check", "/api/check", key],
      ["/api/check/screenshots/:id", "/api/check/screenshots/" + image, key],
      ["/api/command", "/api/command"],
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
      ["/api/refusals", "/api/refusals?" + about],
      ["/api/relay", "/api/relay"],
      ["/api/results/suspects", `/api/results/suspects?${about}&pull=7`],
      ["/api/screenshots/:id", "/api/screenshots/" + image],
      ...setupPart.options.map((part): [string, string] => [
        "/api/setup/:part",
        `/api/setup/${part}?${about}`,
      ]),
      ["/api/setup/export", "/api/setup/export?" + about],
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

test("An answer says why something is missing when a source, a tool or a store fails", async (t) => {
  const routes = await explains(t, { inFinalCheck }, routesOf.final);
  // A new route needs a line in a scene.
  const reads = routes.filter((r) => r.method === "GET").map((r) => r.path);
  assert.deepEqual(
    [...new Set(Object.values(routesOf).flat())].sort(),
    reads.sort(),
  );
});
