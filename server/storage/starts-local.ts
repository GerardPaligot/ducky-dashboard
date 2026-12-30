import { type DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { early } from "../../shared/schema/early.ts";
import {
  localFinding,
  localReview,
  localWork,
} from "../../shared/schema/local.ts";
import { checkProof } from "../../shared/schema/proofs.ts";
import { localReport } from "../../shared/schema/reports.ts";
import { has, insert, liveRuns, recordOf } from "./starts-rows.ts";

// What a restore takes about the reviews in Ducky and the reports.

const locals = [
  "localReviews",
  "localFindings",
  "localFixes",
  "localReports",
  "checkProofs",
] as const;

const localIds = z.object({
  next: z.object({ review: z.array(z.object({ requestId: z.uuid() })) }),
});

// The messages about the findings and the merged code, and the reviewers that started again,
// got their IDs since the copy. Without them, nothing tells that they started.
export function takeLocalIds(db: DatabaseSync, theirs: DatabaseSync) {
  for (const { id, next } of liveRuns(db)) {
    if (!next.local) continue;
    const row = theirs
      .prepare("SELECT record FROM workflowRuns WHERE id=?")
      .get(id);
    if (!row) continue;
    const since = z
      .object({ local: localWork.optional(), early: early.optional() })
      .parse(recordOf(row));
    const ids = localIds.safeParse(recordOf(row)).data?.next.review ?? [];
    const review = next.review?.map((step, i) => ({ ...step, ...ids[i] }));
    db.prepare(
      "UPDATE workflowRuns SET record=json_patch(record, ?) WHERE id=?",
    ).run(JSON.stringify({ ...since, next: { review } }), id);
  }
}

// What the bots found and answered since the copy. Without its run, nothing shows it.
export function takeLocal(db: DatabaseSync, theirs: DatabaseSync) {
  for (const table of locals) {
    if (!has(db, table) || !has(theirs, table)) continue;
    for (const row of theirs.prepare(`SELECT * FROM ${table}`).all()) {
      if (
        "runId" in row &&
        !db.prepare("SELECT 1 FROM workflowRuns WHERE id=?").get(row.runId)
      )
        continue;
      if (table === "localReviews") localReview.parse(recordOf(row));
      if (table === "localFindings") localFinding.parse(recordOf(row));
      if (table === "localReports") localReport.parse(recordOf(row));
      if (table === "checkProofs") checkProof.parse(recordOf(row));
      insert(db, table, row, "OR REPLACE");
    }
  }
}
