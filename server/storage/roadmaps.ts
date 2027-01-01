import { createParsed } from "./parsed.ts";
import { openDatabase, type At } from "./database.ts";
import { z } from "zod";
import {
  roadmap,
  type Roadmap,
  type Step,
} from "../../shared/schema/roadmaps.ts";
import { isOver, topicOf } from "../../shared/roadmaps.ts";
import { raiseForLaunch, raiseForWaits } from "./format.ts";

const toRoadmap = (row: Record<string, unknown>) =>
  roadmap.parse(JSON.parse(z.string().parse(row.record)));

const isAnswer = ({ state }: Roadmap) =>
  state.kind === "proposed" || state.kind === "refused";

// The plans of the leads, and which conversation each key belongs to. One record holds a
// whole plan, so an approval is one write. An older release ignores these tables, and
// then starts nothing.
export function openRoadmaps(path: At) {
  const db = openDatabase(path);
  const toKept = createParsed(roadmap);
  const keptList = db.kept(
    `SELECT id, record FROM roadmaps WHERE ?1 IS NULL OR json_extract(record, '$.projectId') = ?1 ORDER BY rowid`,
    (rows) => rows.map((row) => toKept(row.id, row.record)),
  );
  db.exec(`
    CREATE TABLE IF NOT EXISTS roadmaps (
      id TEXT PRIMARY KEY, record TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS leadKeys (
      chatId TEXT PRIMARY KEY, hash TEXT NOT NULL UNIQUE
    ) STRICT;
  `);
  // Of every project, or of one. It reads each record whole, so ask for one where that is
  // enough.
  const list = (projectId?: string): Roadmap[] => keptList(projectId ?? null);
  const get = (id: string): Roadmap | undefined => {
    const row = db.prepare("SELECT record FROM roadmaps WHERE id=?").get(id);
    return row && toRoadmap(row);
  };
  const remove = (id: string) =>
    db.prepare("DELETE FROM roadmaps WHERE id=?").run(id);
  function raise({ steps }: Roadmap) {
    raiseForLaunch(db, ...steps.map((s) => s.launch));
    raiseForWaits(db, steps);
  }
  // Does nothing for one that was removed meanwhile.
  function save(value: Roadmap) {
    raise(value);
    db.prepare("UPDATE roadmaps SET record=? WHERE id=?").run(
      JSON.stringify(value),
      value.id,
    );
  }
  // Takes the place of the others, or changes nothing.
  function put(value: Roadmap, others: (string | undefined)[]) {
    db.exec("BEGIN IMMEDIATE");
    try {
      for (const id of [value.id, ...others]) if (id) remove(id);
      raise(value);
      db.prepare("INSERT INTO roadmaps VALUES (?,?)").run(
        value.id,
        JSON.stringify(value),
      );
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  // The plans of a project that the owner approved, and those that wait for an answer or
  // got one. Without those that the owner took off the page.
  const of = (projectId: string) => {
    const mine = list(projectId).filter((r) => !r.dismissed);
    return {
      approved: mine.filter((r) => !isAnswer(r)),
      answers: mine.filter(isAnswer),
    };
  };
  return {
    list,
    get,
    of,
    save,
    remove,
    // `replaces` is the earlier answer for the same plan.
    propose: (value: Roadmap, replaces?: string) => put(value, [replaces]),
    // `revised` is the version that it takes the place of.
    approve: (value: Roadmap, revised?: string) => put(value, [revised]),
    // Every version of the plan. Reads and writes without a wait in between.
    rename(id: string, name: string) {
      const known = get(id);
      if (!known) return;
      const { approved, answers } = of(known.projectId);
      for (const r of [...approved, ...answers])
        if (topicOf(r) === topicOf(known)) save({ ...r, name });
    },
    // Reads and writes without a wait in between, so no other change is lost.
    changeStep(id: string, launchId: string, change: Partial<Step>) {
      const known = get(id);
      const step = known?.steps.find((s) => s.launch.requestId === launchId);
      if (!known || !step) return;
      const now = new Date().toISOString();
      const next = { ...step, ...change };
      if (next.state.kind !== step.state.kind) next.stateAt = now;
      const moved = isOver(next.state) && !isOver(step.state);
      save({
        ...known,
        steps: known.steps.map((s) => (s === step ? next : s)),
        movedAt: moved ? now : known.movedAt,
      });
    },
    // Only the hash, so the database cannot give a key away.
    saveKey(chatId: string, hash: string) {
      db.prepare("INSERT OR REPLACE INTO leadKeys VALUES (?,?)").run(
        chatId,
        hash,
      );
    },
    removeKey(chatId: string) {
      db.prepare("DELETE FROM leadKeys WHERE chatId=?").run(chatId);
    },
    chatOf(hash: string): string | undefined {
      const row = db
        .prepare("SELECT chatId FROM leadKeys WHERE hash=?")
        .get(hash);
      return row && z.string().parse(row.chatId);
    },
    close: () => db.close(),
  };
}

export type Roadmaps = ReturnType<typeof openRoadmaps>;
