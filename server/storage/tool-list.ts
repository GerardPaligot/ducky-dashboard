import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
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

// The tools that each orchestrator listed, with the reason why one has no chat. One that is
// gone stays, because its name still says what an older agent ran in.
export function openToolList(path: string) {
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS toolList (
      orchestrator TEXT NOT NULL, provider TEXT NOT NULL, name TEXT NOT NULL,
      problem TEXT, PRIMARY KEY (orchestrator, provider)
    ) STRICT;
  `);
  const all = () =>
    db
      .prepare("SELECT * FROM toolList")
      .all()
      .map((found) => row.parse(found));
  return {
    names() {
      const names: ToolNames = {};
      for (const { orchestrator, provider, name } of all())
        (names[orchestrator] ??= {})[provider] = name;
      return names;
    },
    problem: ({ orchestrator, provider }: ToolRef) =>
      all().find(
        (t) => t.orchestrator === orchestrator && t.provider === provider,
      )?.problem ?? undefined,
    // What the orchestrator listed. What Ducky learned about a tool stays while it is there.
    save(orchestrator: OrchestratorId, tools: FoundTool[]) {
      const add = db.prepare(
        `INSERT INTO toolList VALUES (?,?,?,NULL)
         ON CONFLICT DO UPDATE SET name=excluded.name`,
      );
      const here = JSON.stringify(tools.map(({ id }) => id));
      transaction(db, () => {
        for (const { id, name } of tools) add.run(orchestrator, id, name);
        // One that comes back can have a chat.
        db.prepare(
          `UPDATE toolList SET problem=NULL WHERE orchestrator=?
           AND provider NOT IN (SELECT value FROM json_each(?))`,
        ).run(orchestrator, here);
      });
    },
    setProblem(
      { orchestrator, provider }: ToolRef,
      name: string,
      problem: NoChat | null,
    ) {
      db.prepare(
        `INSERT INTO toolList VALUES (?,?,?,?)
         ON CONFLICT DO UPDATE SET problem=excluded.problem`,
      ).run(orchestrator, provider, name, problem);
    },
    close: () => db.close(),
  };
}

export type ToolList = ReturnType<typeof openToolList>;
