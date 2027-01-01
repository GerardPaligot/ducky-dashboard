import { createRows } from "./parsed.ts";
import { openDatabase, type At } from "./database.ts";
import { z } from "zod";
import { type ComputerId } from "../../shared/places.ts";
import {
  orchestratorId,
  provider,
  type OrchestratorId,
  type ToolRef,
} from "../../shared/schema/tools.ts";
import { type ToolNames } from "../../shared/tool-names.ts";
import { type FoundTool, type NoChat } from "../orchestrators/tools.ts";
import { transaction } from "./transaction.ts";

const row = z.object({
  orchestrator: orchestratorId,
  provider,
  name: z.string(),
  problem: z.enum(["terminal", "old", "runtime"]).nullable(),
});

const columns = `orchestrator TEXT NOT NULL, provider TEXT NOT NULL,
  name TEXT NOT NULL, problem TEXT`;

// The tools that each orchestrator listed, with the reason why one has no chat. One that is
// gone stays, because its name still says what an older agent ran in. Those of the other
// computers have a table of their own, because the key of the first one cannot change.
export function openToolList(path: At) {
  const db = openDatabase(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS toolList (
      ${columns}, PRIMARY KEY (orchestrator, provider)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS computerTools (
      ${columns}, computer TEXT NOT NULL,
      PRIMARY KEY (computer, orchestrator, provider)
    ) STRICT;
  `);
  // The table of a computer, with the condition and the values that its rows need.
  const at = (computer?: ComputerId) =>
    computer
      ? {
          ...{ table: "computerTools", where: "computer=?", more: ",?" },
          own: [computer],
        }
      : { table: "toolList", where: "true", more: "", own: [] };
  const id = "json_array(orchestrator, provider) AS id";
  const here = db.kept(`SELECT *, ${id} FROM toolList`, createRows(row));
  const toTools = createRows(row);
  const there = db.kept(
    "SELECT *, json_array(computer, orchestrator, provider) AS id FROM computerTools",
    toTools,
  );
  const on = db.kept(
    "SELECT *, json_array(computer, orchestrator, provider) AS id FROM computerTools WHERE computer=?",
    toTools,
  );
  const all = (computer?: ComputerId) => (computer ? on(computer) : here());
  return {
    names() {
      const names: ToolNames = {};
      const elsewhere = there();
      // The names of this Mac win.
      for (const { orchestrator, provider, name } of [...elsewhere, ...all()])
        (names[orchestrator] ??= {})[provider] = name;
      return names;
    },
    problem: ({ orchestrator, provider }: ToolRef, computer?: ComputerId) =>
      all(computer).find(
        (t) => t.orchestrator === orchestrator && t.provider === provider,
      )?.problem ?? undefined,
    // What the orchestrator listed. What Ducky learned about a tool stays while it is there.
    save(
      orchestrator: OrchestratorId,
      tools: FoundTool[],
      computer?: ComputerId,
    ) {
      const { more, own, table, where } = at(computer);
      const add = db.prepare(
        `INSERT INTO ${table} VALUES (?,?,?,NULL${more})
         ON CONFLICT DO UPDATE SET name=excluded.name`,
      );
      const here = JSON.stringify(tools.map(({ id }) => id));
      transaction(db, () => {
        for (const { id, name } of tools)
          add.run(orchestrator, id, name, ...own);
        // One that comes back can have a chat.
        db.prepare(
          `UPDATE ${table} SET problem=NULL WHERE ${where} AND orchestrator=?
           AND provider NOT IN (SELECT value FROM json_each(?))`,
        ).run(...own, orchestrator, here);
      });
    },
    setProblem(
      { orchestrator, provider }: ToolRef,
      name: string,
      problem: NoChat | null,
      computer?: ComputerId,
    ) {
      const { more, own, table } = at(computer);
      db.prepare(
        `INSERT INTO ${table} VALUES (?,?,?,?${more})
         ON CONFLICT DO UPDATE SET problem=excluded.problem`,
      ).run(orchestrator, provider, name, problem, ...own);
    },
    close: () => db.close(),
  };
}

export type ToolList = ReturnType<typeof openToolList>;
