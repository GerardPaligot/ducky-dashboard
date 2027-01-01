import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { type Block } from "../../shared/schema/blocks.ts";
import {
  design,
  type Design,
  type DesignEnd,
} from "../../shared/schema/designs.ts";
import { moveEarly } from "./early.ts";
import { blockSince, raiseFormat, raiseForLaunch } from "./format.ts";
import { transaction } from "./transaction.ts";

const startedEarly = "record ->> '$.early' IS NOT NULL";

// The designs of the tasks, each with the copy that the owner approved.
export function openDesigns(path: string) {
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS designs (
      id TEXT PRIMARY KEY, record TEXT NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS earlyDesigns ON designs(id) WHERE ${startedEarly};
  `);
  const parse = (row: Record<string, unknown>) =>
    design.parse(JSON.parse(z.string().parse(row.record)));
  const replace = (value: Design) => {
    value.blocks?.forEach((b) => raiseFormat(db, blockSince(b)));
    db.prepare("UPDATE designs SET record=? WHERE id=?").run(
      JSON.stringify(value),
      value.id,
    );
  };
  const get = (id: string): Design | undefined => {
    const row = db.prepare("SELECT record FROM designs WHERE id=?").get(id);
    return row && parse(row);
  };
  // The design before this work, which is the launch of its builder.
  const ofWork = (id: string): Design | undefined => {
    const row = db
      .prepare(
        "SELECT record FROM designs WHERE json_extract(record, '$.build.requestId')=?",
      )
      .get(id);
    return row && parse(row);
  };
  return {
    get,
    ofWork,
    // The latest first.
    all: (): Design[] =>
      db
        .prepare("SELECT record FROM designs ORDER BY rowid DESC")
        .all()
        .map(parse),
    // The latest one of each task, the latest first.
    latest: (): Design[] =>
      db
        .prepare(
          `SELECT record FROM designs WHERE rowid IN
            (SELECT max(rowid) FROM designs
            GROUP BY json_extract(record, '$.taskId'))
          ORDER BY rowid DESC`,
        )
        .all()
        .map(parse),
    // Every one that started from code that was not merged yet.
    early: (): Design[] =>
      db
        .prepare(`SELECT record FROM designs WHERE ${startedEarly}`)
        .all()
        .map(parse),
    // Takes the place of the open ones of the task. The answer undoes it, for a launch
    // that started nothing.
    add(value: Design, isOpen: (design: Design) => boolean) {
      const others = db
        .prepare(
          "SELECT record FROM designs WHERE json_extract(record, '$.taskId')=?",
        )
        .all(value.taskId)
        .map(parse)
        .filter(isOpen);
      transaction(db, () => {
        for (const other of others)
          replace({ ...other, end: { kind: "stopped", at: value.createdAt } });
        raiseForLaunch(db, value.build);
        db.prepare("INSERT INTO designs VALUES (?,?)").run(
          value.id,
          JSON.stringify(value),
        );
      });
      return () =>
        transaction(db, () => {
          db.prepare("DELETE FROM designs WHERE id=?").run(value.id);
          others.forEach(replace);
        });
    },
    // One whose designer never started, so that its start can make it again.
    forget: (id: string) =>
      void db.prepare("DELETE FROM designs WHERE id=?").run(id),
    // The builder starts from the same code as its designer.
    moveEarly: (from: string, to: string) => moveEarly(db, "designs", from, to),
    // Without an end, nobody decided.
    setEnd(id: string, end?: DesignEnd) {
      const known = get(id);
      if (known) replace({ ...known, end });
    },
    // The rest that can change: what others said about it, and what holds it back.
    change(
      id: string,
      values: Partial<
        Pick<
          Design,
          "build" | "checks" | "hold" | "later" | "opinions" | "returns"
        >
      >,
    ) {
      const known = get(id);
      if (known) replace({ ...known, ...values });
    },
    // Adds a question of its designer, before anybody looks at it.
    addBlock(work: string, value: Block) {
      const known = ofWork(work);
      if (known && known.end?.kind !== "stopped")
        replace({ ...known, blocks: [...(known.blocks ?? []), value] });
    },
    // Changes the last one, unless something else happened to it since `seen`.
    changeBlock(work: string, seen: Block, value: Block, byOwner = false) {
      const known = ofWork(work);
      if (
        !known ||
        known.end?.kind === "stopped" ||
        JSON.stringify(known.blocks?.at(-1)) !== JSON.stringify(seen)
      )
        return false;
      const blocks = [...known.blocks!.slice(0, -1), value];
      const restored = byOwner ? undefined : known.restored;
      replace({ ...known, blocks, restored });
      return true;
    },
    setWaits(id: string, waits?: Design["waits"]) {
      const known = get(id);
      if (known && JSON.stringify(known.waits) !== JSON.stringify(waits))
        replace({ ...known, waits });
    },
    close: () => db.close(),
  };
}

export type Designs = ReturnType<typeof openDesigns>;
