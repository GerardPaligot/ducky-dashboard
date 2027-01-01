import assert from "node:assert/strict";
import { type TestContext } from "node:test";
import { launchBranch } from "../shared/launch.ts";
import { follow, found, setPlace } from "./local.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import { planned } from "./unblock.fixture.ts";
import { lead, uuid } from "./workflows.fixture.ts";

// The step of a plan whose bots review in Ducky, with a final check after it.
export async function here(t: TestContext) {
  const l = await planned(t, {
    settings: { review: [uuid(2)], final: lead },
    prepare: (w) => setPlace(w),
  });
  const { w } = l;
  const branch = launchBranch(l.id);
  return {
    ...{ l, w, f: follow(w, l.id), branch },
    // The agent pushes its commits, as the owner asked.
    pushes: () =>
      memory.setRef(
        w.root,
        "refs/remotes/origin/" + branch,
        "refs/heads/" + branch,
      ),
    // The messages that ask for the pull request.
    asked: () =>
      w.state.sent.filter((s) => s.prompt.includes("open one pull request")),
  };
}

export type Here = Awaited<ReturnType<typeof here>>;

// Until the work is committed, reviewed and corrected.
export async function corrected({ l, f }: Here) {
  await f.writes();
  await f.commits();
  await f.reviews([found("The list is empty.")]);
  await l.look();
  assert.equal((await l.at())[1], "waiting fix");
  await f.fixes();
}

// GitHub already has all the work in its default branch, so nothing is left to send.
export const lands = ({ branch, w }: Here) =>
  memory.setRef(w.root, "refs/remotes/origin/main", "refs/heads/" + branch);

export async function check({ l, w }: Here, times = 1) {
  for (let i = 0; i < times; i++) {
    w.pass(3);
    await l.look();
  }
}
