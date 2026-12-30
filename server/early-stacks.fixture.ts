import { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { type Early } from "../shared/schema/early.ts";
import { type Workflow } from "../shared/schema/workflows.ts";
import { folder } from "../testing/folder.ts";
import {
  earlyWorld,
  type EarlyWorld,
  type MergeWay,
  pair,
} from "./early.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import { type Stacks } from "./sources/roles.ts";
import { openWorkflows } from "./storage/workflows.ts";

// Two tasks of a project whose early pull requests open on each other, and what GitHub does
// with them. Its branches are those of the repository `github`.

const heads = "refs/heads/";

export async function stackWorld(
  t: TestContext,
  settings: Partial<Workflow> = {},
) {
  const l = await earlyWorld(t, settings);
  const { pulls, w } = l;
  const { github, root, services } = w;
  const hub = {
    // The pull requests of the one stack, the lowest first.
    stack: [] as number[],
    links: 0,
    // Why GitHub refuses the next links, or "never" for one that it always refuses.
    refuses: undefined as "now" | "never" | undefined,
    bases: [] as string[],
    dismisses: true as boolean | undefined,
    // How often somebody read them.
    rules: 0,
    signed: false,
    approved: new Set<number>(),
    others: new Set<number>(),
    offline: false,
  };
  const reach = () => {
    if (hub.offline) throw Error("private");
  };
  const pullOf = (number: number) => pulls.find((p) => p.number === number)!;
  const stacks: Stacks = {
    has: async () => true,
    async rules() {
      hub.rules += 1;
      reach();
      return { dismisses: hub.dismisses, signed: hub.signed };
    },
    async of(_, number) {
      reach();
      return hub.stack.includes(number)
        ? hub.stack.map((n) => ({
            number: n,
            open: pullOf(n).state === "OPEN",
          }))
        : [];
    },
    async link(_, below, above) {
      reach();
      hub.links++;
      if (hub.refuses) throw Error(hub.refuses);
      hub.stack = [below, above];
    },
    async setBase(_, number, base) {
      reach();
      hub.bases.push(`${number} ${base}`);
      pullOf(number).base = base;
    },
    isRefused: (error) => (error as Error).message === "never",
  };
  services.stacksOf = () => stacks;
  const read = services.readOpenPR;
  services.readOpenPR = async (...args) => {
    reach();
    const pr = await read(...args);
    return (
      pr && {
        ...pr,
        headRefOid: memory.id(github, heads + pullOf(pr.number).branch),
        mine: !hub.others.has(pr.number),
        approved: hub.approved.has(pr.number),
      }
    );
  };
  const choose = (on: boolean) =>
    w.post("workflows", { type: "stacking", sourceId: root, on });
  assert.equal((await choose(true)).status, 200);

  let asked = 0;
  t.after(memory.onAsk((name) => void (name === "pushOver" && asked++)));
  // Brings a commit of this Mac to GitHub, as a usual push.
  const publish = (
    branch: string,
    commit = memory.id(root, heads + branch),
  ) => {
    memory.fetch(github);
    memory.setRef(github, heads + branch, commit);
    return commit;
  };
  const more = {
    ...{ hub, choose, publish },
    pushed: () => asked,
    // The commit of a branch on GitHub.
    there: (branch: string) => memory.id(github, heads + branch),
    // The agent of a step opens its pull request.
    async opens(n: number, change: Parameters<EarlyWorld["pull"]>[1] = {}) {
      const pull = await l.pull(n, change);
      publish(pull.branch);
      return pull;
    },
    early: (id: string): Early => {
      const store = openWorkflows(w.dbPath);
      try {
        return store.run(id)!.early!;
      } finally {
        store.close();
      }
    },
    // Somebody else commits on a branch of GitHub.
    byOther(branch: string, files: Record<string, string>) {
      const path = join(folder("other"), "tree");
      memory.addWorktree(github, path, {
        ...{ create: "other-" + crypto.randomUUID(), from: heads + branch },
      });
      l.put(path, files);
      memory.add(path);
      const commit = memory.commit(path, "Theirs");
      memory.setRef(github, heads + branch, commit);
      return commit;
    },
    // What GitHub does with the branch above after a merge below.
    updatesAbove(number: number, start: string) {
      const pull = pullOf(number);
      const path = join(folder("above"), "tree");
      memory.addWorktree(github, path, {
        ...{ create: "above-" + number, from: heads + pull.branch },
      });
      const now = memory.replay(path, "main", start);
      memory.setRef(github, heads + pull.branch, now);
      pull.base = "main";
      return now;
    },
  };
  return Object.assign(l, more);
}

export type StackWorld = Awaited<ReturnType<typeof stackWorld>>;

// Both tasks were reviewed. The first one has its pull request, and the second one does not.
export async function ready(
  t: TestContext,
  settings: Partial<Workflow> = {},
  files: Record<string, string> = { "two.ts": "two" },
) {
  const l = await stackWorld(t, settings);
  await l.run(pair());
  const one = await l.code(1, { "one.ts": "one" });
  await one.approved();
  const two = await l.task(2);
  await two.write(files, "Second");
  await two.ready();
  await l.look();
  await two.approved();
  return { l, one, two };
}

export type Ready = Awaited<ReturnType<typeof ready>>;

// The agent of a step ends the turn that opened its pull request.
export async function opened({ l, one, two }: Ready) {
  const lower = await l.opens(1);
  l.w.end(one.author);
  await l.look();
  const upper = await l.opens(2, { base: lower.branch });
  l.w.end(two.author);
  await l.look();
  return { l, one, two, lower, upper };
}

export const stacked = async (...given: Parameters<typeof ready>) =>
  opened(await ready(...given));

export type Stacked = Awaited<ReturnType<typeof stacked>>;

// The branch below gets a commit, here and on GitHub.
export async function grows(
  { l, lower, one }: Pick<Stacked, "l" | "lower" | "one">,
  files: Record<string, string> = { "one.ts": "better" },
) {
  const commit = await one.write(files, "Correct it");
  l.publish(lower.branch);
  return commit;
}

export const lands = async (s: Stacked, way: MergeWay = "squash") => {
  await s.l.land(1, way);
};

export const mergeFirst = "waiting update Merge #71 first.";

// GitHub gets its time to update the branch above.
export const pass = (t: TestContext, seconds = 121) =>
  t.mock.timers.setTime(Date.now() + seconds * 1000);

export const branchOf = ({ upper }: Pick<Stacked, "upper">) => upper.branch;

// What holds back an update, how it ends, and what the page says meanwhile.
export const blocked = [
  [
    "another author below",
    ({ l }: Stacked) => l.hub.others.add(71),
    ({ l }: Stacked) => l.hub.others.clear(),
    "#71 is not your pull request.",
  ],
  [
    "another author",
    ({ l }: Stacked) => l.hub.others.add(72),
    ({ l }: Stacked) => l.hub.others.clear(),
    "#72 is not your pull request.",
  ],
  [
    "an agent at work below",
    ({ l, one }: Stacked) => {
      l.w.state.agents.find((a) => a.id === one.author)!.status = "running";
    },
    ({ l, one }: Stacked) => l.w.end(one.author),
    "An agent works on #71.",
  ],
  [
    "changes below that nobody committed",
    ({ one }: Stacked) => one.change("one.ts"),
    ({ one }: Stacked) => memory.reset(one.path, "HEAD"),
    "The worktree of #71 has uncommitted changes.",
  ],
  [
    "changes that nobody committed",
    ({ two }: Stacked) => two.change("two.ts"),
    ({ two }: Stacked) => memory.reset(two.path, "HEAD"),
    "The worktree of #72 has uncommitted changes.",
  ],
  [
    "another branch below",
    ({ one }: Stacked) => memory.checkout(one.path, { create: "aside" }),
    ({ lower, one }: Stacked) => memory.checkout(one.path, lower.branch),
    "The worktree of #71 is on another branch.",
  ],
  [
    "commits below that nobody pushed",
    ({ one }: Stacked) => one.write({ "more.ts": "later" }, "Later"),
    ({ l, lower }: Stacked) => l.publish(lower.branch),
    "#71 has commits that are only on this Mac.",
  ],
  [
    "commits that nobody pushed",
    ({ two }: Stacked) => two.write({ "two.ts": "later" }, "Later"),
    (s: Stacked) => s.l.publish(branchOf(s)),
    "#72 has commits that are only on this Mac.",
  ],
] as const;
