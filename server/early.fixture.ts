import { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { launchBranch } from "../shared/launch.ts";
import { type Task } from "../shared/schema/tasks.ts";
import { type OrchestratorId } from "../shared/schema/tools.ts";
import { type Workflow } from "../shared/schema/workflows.ts";
import { folder } from "../testing/folder.ts";
import { mergeable } from "./final.fixture.ts";
import { follow, setPlace } from "./local.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import { after, leadWorld, step } from "./roadmaps.fixture.ts";
import { automatic, onGitHub } from "./workflows.fixture.ts";

// A plan whose steps are reviewed in Ducky, and whose pull requests have the real commits of
// their branches.

export type MergeWay = "merge" | "squash" | "rebase";

export const linkedTo = (...ids: string[]): Task["relations"] => ({
  blockedBy: {
    tasks: ids.map((id) => ({ id, title: "", url: "", completed: false })),
    unchecked: 0,
  },
  blocking: { tasks: [], unchecked: 0 },
});

// The second step starts from the code of the first one.
export const pair = () => [
  step(1),
  step(2, { after: after(["step-1", "code"]) }),
];

// Null deletes the file.
function put(root: string, name: string, text: string | null) {
  const path = join(root, name);
  if (text === null) return rmSync(path);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

export async function earlyWorld(
  t: TestContext,
  { final, ...settings }: Partial<Workflow> = {},
  tool: OrchestratorId = "paseo",
) {
  const l = await leadWorld(
    ...([t, { ...automatic, ...settings }, onGitHub, tool] as const),
  );
  const { pulls, w } = l;
  const { github, root, services, state, trees } = w;
  await setPlace(w, { summary: true });
  // The Chief of Staff of this world comes after its workflow.
  if (final)
    await l.ok("workflows", {
      ...{ type: "save", workflow: Object.assign(w.workflow, { final }) },
    });
  state.inDucky = { summary: true };
  for (const task of l.tasks.values()) task.relations = linkedTo();
  // GitHub gets the branches of this Mac, as after a push.
  memory.setOrigin(github, "git@github.com:example/app.git");
  memory.connect(github, root);

  const heads = new Map<number, string>();
  const urlOf = (number: number) =>
    "https://github.com/example/app/pull/" + number;
  const known = <T>(value: T) => {
    if (state.githubDown) throw Error("private");
    return value;
  };
  const pullAt = (number: number) =>
    known(pulls.find((p) => p.number === number));
  services.readOpenPR = async (_, number) => {
    const pull = pullAt(number);
    return pull?.state === "OPEN"
      ? {
          ...{ number, title: pull.title, branch: pull.branch },
          ...{ baseRefName: pull.base, intoDefault: pull.base === "main" },
          ...{ url: urlOf(number), headRefOid: heads.get(number) },
          ...{ isCrossRepository: false, review: "unknown", draft: false },
          ...mergeable,
        }
      : undefined;
  };
  services.readPRState = async (url) =>
    pullAt(Number(url.split("/").at(-1)))!.state;
  services.readMergeFacts = async (_, number) => {
    const { base, state, title } = pullAt(number)!;
    return {
      ...{ url: urlOf(number), number, title, state, base, files: 1 },
      ...{ head: heads.get(number)!, commits: 1, closes: [] },
      ...{ first: undefined, methods: ["squash"], deletesBranch: false },
    };
  };
  services.readBranch = async (_, branch) => {
    const pull = known(pulls.find((p) => p.branch === branch));
    return pull ? { pushed: true, prNumber: pull.number } : { pushed: false };
  };

  const idOf = async (n: number) => (await l.step(n)).launchId;
  const more = {
    // The task of a step, once it started.
    async task(n: number) {
      const id = await idOf(n);
      const f = follow({ ...w }, id);
      const { path } = f;
      return Object.assign(f, {
        id,
        shown: () => f.task(),
        head: () => memory.id(path),
        // Its author commits these files.
        async write(files: Record<string, string | null>, title = "Work") {
          for (const [name, text] of Object.entries(files))
            put(path, name, text);
          return f.commit(title);
        },
        // Its author ends its turn, then names its commit when Ducky asks for it.
        async ready() {
          w.end(f.author);
          await w.observe();
          f.says("Ready for review: " + memory.id(path));
          await w.observe();
        },
        // Every reviewer of it ends without a finding.
        async approved() {
          const { steps } = await f.task();
          for (const place of steps.filter((s) => s.id === "review").keys())
            await f.reviews([], place);
          await l.look();
        },
        async where() {
          const { state } = await f.task();
          return [
            state.kind,
            "step" in state ? state.step : "",
            "note" in state ? state.note : "",
            "reason" in state ? state.reason : "",
          ]
            .filter(Boolean)
            .join(" ");
        },
        // Does what the last message or prompt about the merged code asks for.
        update(to: { prompt: string } = more.asked().at(-1)!) {
          const [, onto] = /`git merge --no-edit (\w+)`/.exec(to.prompt) ?? [];
          if (onto) return memory.join(path, onto);
          const [, base, start] =
            /--onto (\w+) (\w+)`/.exec(to.prompt) ??
            assert.fail("no command in " + to.prompt);
          return memory.replay(path, base, start);
        },
      });
    },
    // The code of a step, which its reviewers read next.
    async code(n: number, files: Record<string, string>) {
      const f = await more.task(n);
      await f.write(files, "Work " + n);
      await f.ready();
      await l.look();
      return f;
    },
    // The messages and the prompts about the merged code.
    asked: () =>
      [...state.sent, ...state.started].filter((s) =>
        s.prompt.includes("are merged now"),
      ),
    // Somebody opens the pull request of a step, or its agent does.
    async pull(n: number, change: Parameters<typeof l.openPull>[1] = {}) {
      const id = await idOf(n);
      const branch = launchBranch(id) + state.suffix;
      const head = memory.id(root, branch);
      memory.setRef(root, "refs/remotes/origin/" + branch, head);
      heads.set(70 + n, head);
      return l.openPull(n, { branch, ...change });
    },
    // Merges it with its commits, as GitHub does.
    async land(n: number, way: MergeWay = "squash") {
      const pull =
        pulls.find((p) => p.number === 70 + n) ?? (await more.pull(n));
      memory.fetch(github);
      const branch = "origin/" + pull.branch;
      const start = await memory.git.mergeBase(github, "main", branch);
      if (way === "merge") memory.join(github, branch);
      else if (way === "rebase") {
        const temporary = join(folder("land"), "tree");
        memory.addWorktree(github, temporary, {
          ...{ create: "land-" + n, from: branch },
        });
        memory.reset(github, memory.replay(temporary, "main", start));
      } else {
        const path = join(trees, await idOf(n));
        for (const file of await memory.git.statusSince(github, start, branch))
          put(
            github,
            file.path,
            file.status === "D"
              ? null
              : readFileSync(join(path, file.path), "utf8"),
          );
        memory.add(github);
        memory.commit(github, "Squash " + n);
      }
      pull.state = "MERGED";
      pull.commit = memory.id(github, "main");
      return pull;
    },
    // Another commit of the default branch, from somebody else.
    advance(files: Record<string, string>) {
      for (const [name, text] of Object.entries(files)) put(github, name, text);
      memory.add(github);
      return memory.commit(github, "Something else");
    },
    treeOf: (id: string) => join(trees, id),
    // Writes files into a folder.
    put(path: string, files: Record<string, string>) {
      for (const [name, text] of Object.entries(files)) put(path, name, text);
    },
    remove: (path: string, name: string) => put(path, name, null),
  };
  return Object.assign(l, more);
}

export type EarlyWorld = Awaited<ReturnType<typeof earlyWorld>>;

// Both tasks change files, and the second one started from the code of the first one.
export async function started(
  t: TestContext,
  ...given: [
    Parameters<typeof earlyWorld>[1]?,
    Parameters<typeof earlyWorld>[2]?,
  ]
) {
  const l = await earlyWorld(t, ...given);
  await l.run(pair());
  const one = await l.code(1, { "one.ts": "one", "both.ts": "one" });
  const start = one.head();
  await one.approved();
  const two = await l.task(2);
  await two.write({ "two.ts": "two" }, "Second");
  await two.ready();
  await l.look();
  return { l, one, two, start };
}

// The same, once nothing but the merge of the first task is missing.
export async function waiting(...given: Parameters<typeof started>) {
  const s = await started(...given);
  await s.two.approved();
  return s;
}

export const waits =
  "waiting update Its code is ready. It waits for the merge of “Issue 1”.";

export const ownFiles = async (l: EarlyWorld, head: string) => {
  const start = await memory.git.mergeBase(l.w.root, "origin/main", head);
  return (await memory.git.statusSince(l.w.root, start, head)).map(
    (f) => f.path,
  );
};

// The author does what the last message says, and Ducky looks.
export async function updates({ l, two }: Awaited<ReturnType<typeof waiting>>) {
  two.update();
  l.w.end(two.author);
  await l.look();
}

export const resume = ({ l, two }: Awaited<ReturnType<typeof waiting>>) =>
  l.w.post("workflows", { type: "resume", id: two.id });
