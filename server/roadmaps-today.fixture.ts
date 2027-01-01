import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { type StepState } from "../shared/schema/roadmaps.ts";
import { after, step, task, type LeadWorld } from "./roadmaps.fixture.ts";
import { accepted, recordsOf } from "./roadmaps-several.fixture.ts";

// A plan of 30 steps as a release stored it that knew one plan for each project.

// What such a record never has.
const newer = {
  plan: ["name", "topic", "dismissed", "filesUnread"],
  step: ["afterPlans", "files", "changedBy"],
};

const at = new Date().toISOString();

// The steps that did not start, by their state.
export const notStarted: Record<number, StepState> = {
  11: { kind: "waiting", note: "It waits for a free place." },
  12: { kind: "stopped", reason: "The owner has to look at it." },
  13: { kind: "unconfirmed", reason: "No answer." },
};

export const kindsOf = (steps: { key: string; state: StepState }[]) =>
  Object.fromEntries(steps.map((s) => [s.key.slice(5), s.state.kind]));

const change = (path: string, record: Record<string, any>) => {
  const db = new DatabaseSync(path);
  db.prepare("UPDATE roadmaps SET record = ? WHERE id = ?").run(
    JSON.stringify(record),
    record.id,
  );
  db.close();
};

// Its states are true: its agents started, ended and were merged. Ducky stops, `during` can
// change the records, and the new release starts.
export async function today(l: LeadWorld) {
  l.addTasks(34);
  await l.ok("limits", { type: "mac", running: 10 });
  accepted(
    await l.propose(
      Array.from({ length: 30 }, (_, i) =>
        // Only the first ten can start, or a slow one could lose its place to a later one.
        step(
          i + 1,
          i >= 10 ? { after: after("step-" + (i >= 13 ? i - 3 : 1)) } : {},
        ),
      ),
    ),
  );
  accepted(await l.approve());
  for (let i = 0; i < 5 && l.started().length < 10; i++) await l.look();
  assert.equal(l.started().length, 10);
  await l.ok("plans", { type: "pause", paused: true });
  // Merged, left out, failed, and one with an open pull request.
  await l.finish(1);
  for (const n of [2, 3])
    l.w.end(l.w.agent((await l.step(n)).launchId), { status: "failed" });
  await l.look();
  const { id } = (await l.approved())!;
  const { launchId } = await l.step(2);
  accepted(await l.send({ type: "leave", id, launchId }));
  await l.write(4);
  await l.openPull(4);
  await l.look();
  return {
    id,
    // Writes the record as raw JSON, with nothing that the older release did not know.
    store(resumes = true) {
      for (const record of recordsOf(l.w.dbPath)) {
        for (const key of newer.plan) delete record[key];
        for (const s of record.steps) {
          for (const key of newer.step) delete s[key];
          const n = Number(s.key.slice(5));
          if (record.state.kind === "running" && notStarted[n])
            Object.assign(s, { state: notStarted[n], stateAt: at });
          // One in its review, which its workflow or its agent then corrects.
          if (n === 5) s.state = { kind: "review" };
        }
        change(l.w.dbPath, record);
      }
      if (resumes) l.w.sql("DELETE FROM plansPaused");
    },
    // Every step that has an agent, and how many it got.
    async starts() {
      const count = new Map<string, number>();
      for (const launch of l.started())
        count.set(launch, (count.get(launch) ?? 0) + 1);
      return count;
    },
    freeTask: task(34),
  };
}
