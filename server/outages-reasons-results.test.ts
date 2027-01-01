import "../testing/setup.ts";
import { judges, judging } from "./completions.fixture.ts";
import {
  bearer,
  everything,
  inCompass,
  withOwnJobs,
  inLesson,
  type Scene,
} from "./outages.fixture.ts";
import { inTeamLesson } from "./team-lessons.fixture.ts";
import { test, type TestContext } from "node:test";
import { keyOf } from "./final.fixture.ts";
import { explains, routesOf } from "./outages-reasons.fixture.ts";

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

test("An answer about a result or a lesson says why something is missing", async (t) => {
  await explains(
    t,
    { inResultCheck, inLesson, inTeamLesson, inCompass, withOwnJobs },
    routesOf.results,
  );
});
