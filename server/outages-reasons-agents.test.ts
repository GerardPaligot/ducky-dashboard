import "../testing/setup.ts";
import { withWorkbench } from "./harness.fixture.ts";
import { comparing } from "./bug-tests.fixture.ts";
import { farWorld } from "./computers/world.fixture.ts";
import { bearer, everything, inWork, type Scene } from "./outages.fixture.ts";
import { test, type TestContext } from "node:test";
import { found, inFix, inReview } from "./local.fixture.ts";
import { uuid } from "./workflows.fixture.ts";
import { explains, routesOf } from "./outages-reasons.fixture.ts";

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

test("An answer about an agent at work says why something is missing", async (t) => {
  await explains(
    t,
    { inLocalReview, inLocalFix, inBugTest, onComputer, inWork },
    routesOf.agents,
  );
});
