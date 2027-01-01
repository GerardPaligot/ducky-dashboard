import "../testing/setup.ts";
import { bearer, everything, inGarden, type Scene } from "./outages.fixture.ts";
import { test, type TestContext } from "node:test";
import { approving, readers, studio } from "./designs.fixture.ts";
import { keyOf } from "./final.fixture.ts";
import { splitWorld } from "./splits.fixture.ts";
import { looking, looks } from "./unblock.fixture.ts";
import { explains, routesOf } from "./outages-reasons.fixture.ts";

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

test("An answer about a plan, a design or the garden says why something is missing", async (t) => {
  await explains(
    t,
    { inPlan, inDesign, inApproval, inSplit, inGarden },
    routesOf.plans,
  );
});
