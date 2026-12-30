import "../../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { setPlace } from "../local.fixture.ts";
import { type Stacks } from "../sources/roles.ts";
import { world } from "../workflows.fixture.ts";

// A project whose bots review in Ducky, and a code service that has stacks.
async function stackWorld(t: TestContext) {
  const w = await world(t);
  const { root, services } = w;
  const s = {
    ...w,
    signed: [] as string[],
    has: true,
    down: false,
    asked: [] as string[],
  };
  const stacks = {
    async has() {
      if (s.down) throw Error("private");
      return s.has;
    },
    async rules(_: string, branch: string) {
      s.asked.push(branch);
      return { signed: s.signed.includes(branch) };
    },
  } as Partial<Stacks> as Stacks;
  services.stacksOf = () => stacks;
  await setPlace(w, { summary: true });
  return Object.assign(s, {
    can: async () =>
      (await w.get("stacks?sourceId=" + encodeURIComponent(root))).body,
    choose: (on: boolean, sourceId = root) =>
      w.post("workflows", { type: "stacking", sourceId, on }),
    chosen: async () => (await w.get("snapshot")).body.workflows.stacking,
  });
}

test("The pull requests can open on top of each other, and the choice is kept", async (t) => {
  const s = await stackWorld(t);
  assert.deepEqual(await s.can(), { can: true });
  assert.deepEqual(s.asked.sort(), ["ducky/early", "main"]);
  assert.equal((await s.choose(true)).status, 200);
  assert.equal((await s.choose(true)).status, 200);
  assert.deepEqual(await s.chosen(), [{ sourceId: s.root }]);
  // Turning it off needs no answer of the code service.
  s.down = true;
  assert.equal((await s.choose(false)).status, 200);
  assert.deepEqual(await s.chosen(), []);
});

type World = Awaited<ReturnType<typeof stackWorld>>;

for (const [name, change, why, failed] of [
  [
    "a service without stacks",
    (s: World) => (s.services.stacksOf = () => undefined),
    "Only for a project on GitHub.",
  ],
  [
    "a review on the pull request",
    (s: World) => setPlace(s, { in: "github" }),
    "Only when the bots review in Ducky first.",
  ],
  [
    "a repository without stacks",
    (s: World) => (s.has = false),
    "GitHub does not offer stacks in this repository.",
  ],
  ...["main", "ducky/early"].map(
    (branch) =>
      [
        `signed commits on ${branch}`,
        (s: World) => s.signed.push(branch),
        "A rule of this repository requires signed commits, and an update can remove the signature.",
      ] as const,
  ),
  [
    "no answer",
    (s: World) => (s.down = true),
    "Ducky could not check this repository.",
    true,
  ],
] as const)
  test(`The choice is refused with ${name}`, async (t) => {
    const s = await stackWorld(t);
    await change(s);
    // The page offers another try only when the check failed.
    assert.deepEqual(await s.can(), {
      ...{ can: false, why },
      ...(failed && { failed }),
    });
    const { body, status } = await s.choose(true);
    assert.deepEqual(
      [status, body.error],
      [409, failed ? why + " Try again." : why],
    );
    assert.deepEqual(await s.chosen(), []);
  });

test("Another folder has no choice", async (t) => {
  const s = await stackWorld(t);
  assert.equal((await s.choose(true, "/elsewhere")).status, 403);
  assert.equal((await s.get("stacks?sourceId=/elsewhere")).status, 403);
  assert.equal((await s.get("stacks")).status, 403);
});
