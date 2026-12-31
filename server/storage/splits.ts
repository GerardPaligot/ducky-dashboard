import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { type ApprovedLaunch } from "../../shared/schema/launch.ts";
import {
  split,
  type Split,
  type WalkStep,
} from "../../shared/schema/splits.ts";
import { isOver } from "../../shared/roadmaps.ts";
import { isOpenSplit } from "../../shared/splits.ts";
import { raiseForLaunch } from "./format.ts";

export const readSplit = (row: Record<string, unknown>) =>
  split.parse(JSON.parse(z.string().parse(row.record)));

// Every start of a split, in any state.
export const stepsOf = ({
  build,
  parts,
  propose,
  research,
}: Pick<Split, "build" | "parts" | "propose" | "research">): WalkStep[] => [
  ...(research ? [research] : []),
  ...(propose ? [propose] : []),
  ...[build, ...parts],
];

export const splitLaunches = (value: Split): ApprovedLaunch[] =>
  stepsOf(value).map((s) => s.launch);

// The big tasks that become a few sub tasks. One record holds a whole split, so an approval
// is one write.
export function openSplits(path: string) {
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS splits (
      id TEXT PRIMARY KEY, taskId TEXT NOT NULL, record TEXT NOT NULL
    ) STRICT;
  `);
  // One that is over stays, and each refresh asks for all of them. So each record is only
  // checked again once it changed.
  const known = new Map<unknown, { record: unknown; value: Split }>();
  function read(row: Record<string, unknown>): Split {
    const { id, record } = row;
    const last = known.get(id);
    if (last && last.record === record) return last.value;
    const value = readSplit(row);
    known.set(id, { record, value });
    return value;
  }
  const get = (id: string): Split | undefined => {
    const row = db.prepare("SELECT id, record FROM splits WHERE id=?").get(id);
    return row && read(row);
  };
  const list = (): Split[] =>
    db.prepare("SELECT id, record FROM splits ORDER BY rowid").all().map(read);
  const openOf = (taskId: string) =>
    db
      .prepare("SELECT id, record FROM splits WHERE taskId=? ORDER BY rowid")
      .all(taskId)
      .map(read)
      .find(isOpenSplit);
  function save(value: Split) {
    const other = isOpenSplit(value) && openOf(value.taskId);
    if (other && other.id !== value.id)
      throw Error("This task already has a split.");
    // Its first launch is one that an older release does not know.
    raiseForLaunch(db, ...splitLaunches(value));
    db.prepare(
      "INSERT INTO splits VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET record=excluded.record",
    ).run(value.id, value.taskId, JSON.stringify(value));
  }
  return {
    get,
    list,
    openOf,
    save,
    // Reads and writes without a wait in between, so no other change is lost.
    changeStep(id: string, requestId: string, change: Partial<WalkStep>) {
      const known = get(id);
      const step = known && stepsOf(known).find(isIt);
      if (!known || !step) return;
      function isIt({ launch }: WalkStep) {
        return launch.requestId === requestId;
      }
      const now = new Date().toISOString();
      const next = { ...step, ...change };
      if (next.state.kind !== step.state.kind) next.stateAt = now;
      const put = <T extends WalkStep>(value: T): T =>
        isIt(value) ? { ...value, ...next } : value;
      const { build, parts, propose, research, state } = known;
      save({
        ...known,
        build: put(build),
        research: research && put(research),
        propose: propose && put(propose),
        parts: parts.map(put),
        movedAt:
          isOver(next.state) && !isOver(step.state) ? now : known.movedAt,
        // From here on, it is a task as any other.
        ...(state.kind === "whole" &&
          isIt(build) &&
          next.state.kind === "working" && {
            state: { kind: "over", at: now, how: "whole" },
            version: known.version + 1,
          }),
      });
    },
    close: () => db.close(),
  };
}

export type Splits = ReturnType<typeof openSplits>;
