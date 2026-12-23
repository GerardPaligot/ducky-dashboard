import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import {
  assignment,
  duckyProject,
  type Assignment,
  type DuckyProject,
  type SourceProject,
} from "../../shared/schema.ts";

// A checkout path, possibly prefixed with its host. Anything else is an old Paseo id.
const isPath = (column: string) =>
  `(${column} GLOB '/*' OR ${column} GLOB '*:/*')`;

export function openProjects(path: string) {
  const db = new DatabaseSync(path);
  const hasColumn = (table: string, name: string) =>
    !!db
      .prepare("SELECT 1 FROM pragma_table_info(?) WHERE name = ?")
      .get(table, name);
  if (hasColumn("projects", "paseoProjectId")) {
    const backup = path + ".before-orca";
    if (path !== ":memory:" && !existsSync(backup))
      db.prepare("VACUUM INTO ?").run(backup);
    db.exec("ALTER TABLE projects RENAME COLUMN paseoProjectId TO sourceId");
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS selection (id TEXT PRIMARY KEY) STRICT;
    CREATE TABLE IF NOT EXISTS globalRuns (
      requestId TEXT PRIMARY KEY, digest TEXT NOT NULL, agentId TEXT
    ) STRICT;
    CREATE TABLE IF NOT EXISTS assignments (
      requestId TEXT PRIMARY KEY,
      projectId TEXT NOT NULL REFERENCES projects(id),
      digest TEXT NOT NULL,
      record TEXT NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS projectAssignments ON assignments(projectId);
    CREATE UNIQUE INDEX IF NOT EXISTS agentTurns ON assignments(
      json_extract(record, '$.existingAgentId'), json_extract(record, '$.previousUpdate')
    );
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY, sourceId TEXT NOT NULL, asanaProjectId TEXT NOT NULL,
      workspaceId TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
      workspaceName TEXT NOT NULL, repository TEXT NOT NULL,
      UNIQUE (sourceId, asanaProjectId)
    ) STRICT;
  `);
  if (!hasColumn("globalRuns", "taskId"))
    db.exec("ALTER TABLE globalRuns ADD COLUMN taskId TEXT");
  if (!hasColumn("projects", "asanaKind"))
    db.exec(
      "ALTER TABLE projects ADD COLUMN asanaKind TEXT NOT NULL DEFAULT 'project' CHECK (asanaKind IN ('project', 'task'))",
    );
  function transaction(write: () => void) {
    db.exec("BEGIN IMMEDIATE");
    try {
      write();
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  return {
    globalRun(requestId: string) {
      return db
        .prepare("SELECT digest,agentId FROM globalRuns WHERE requestId=?")
        .get(requestId);
    },
    taskRuns() {
      return z
        .array(
          z.object({
            requestId: z.string(),
            agentId: z.string().nullable(),
            taskId: z.string(),
          }),
        )
        .parse(
          db
            .prepare(
              "SELECT requestId,agentId,taskId FROM globalRuns WHERE taskId IS NOT NULL ORDER BY rowid DESC",
            )
            .all(),
        );
    },
    reserveGlobal(requestId: string, digest: string, taskId?: string) {
      return (
        db
          .prepare(
            "INSERT INTO globalRuns(requestId,digest,taskId) VALUES (?,?,?) ON CONFLICT(requestId) DO NOTHING",
          )
          .run(requestId, digest, taskId ?? null).changes === 1
      );
    },
    confirmGlobal(requestId: string, agentId: string) {
      db.prepare("UPDATE globalRuns SET agentId=? WHERE requestId=?").run(
        agentId,
        requestId,
      );
    },
    assignments(projectId: string) {
      return db
        .prepare(
          "SELECT record FROM assignments WHERE projectId=? ORDER BY rowid DESC",
        )
        .all(projectId)
        .map((row) =>
          assignment.parse(JSON.parse(z.string().parse(row.record))),
        );
    },
    previous(requestId: string, digest: string) {
      const row = db
        .prepare("SELECT digest,record FROM assignments WHERE requestId=?")
        .get(requestId);
      if (!row) return;
      return row.digest === digest
        ? assignment.parse(JSON.parse(z.string().parse(row.record)))
        : null;
    },
    reserve(record: Assignment, digest: string) {
      // An interrupted process cannot know whether the command was accepted.
      return (
        db
          .prepare(
            "INSERT INTO assignments VALUES (?,?,?,?) ON CONFLICT DO NOTHING",
          )
          .run(
            record.requestId,
            record.projectId,
            digest,
            JSON.stringify(record),
          ).changes === 1
      );
    },
    confirm(record: Assignment) {
      db.prepare("UPDATE assignments SET record=? WHERE requestId=?").run(
        JSON.stringify(record),
        record.requestId,
      );
    },
    close: () => db.close(),
    enabled() {
      return new Set(
        db
          .prepare("SELECT id FROM selection")
          .all()
          .map((row) => z.string().parse(row.id)),
      );
    },
    // Only replaces what the dashboard listed: a tool that is down, or an id that
    // is not adopted yet, keeps its selection.
    select(ids: string[], listed: string[]) {
      transaction(() => {
        const remove = db.prepare("DELETE FROM selection WHERE id=?");
        for (const id of listed) remove.run(id);
        const add = db.prepare("INSERT OR IGNORE INTO selection VALUES (?)");
        for (const id of ids) add.run(id);
      });
    },
    adoptPaths(roots: Map<string, string>, workspaces: Map<string, string>) {
      const pending = db
        .prepare(
          `SELECT 1 FROM selection WHERE NOT ${isPath("id")}
          UNION ALL SELECT 1 FROM projects WHERE NOT ${isPath("sourceId")} OR NOT ${isPath("workspaceId")}
          UNION ALL SELECT 1 FROM assignments WHERE NOT ${isPath("json_extract(record, '$.workspaceId')")}
          LIMIT 1`,
        )
        .get();
      if (!pending) return;
      transaction(() => {
        for (const [id, root] of roots) {
          // Paseo uses the path as the id of a project without a remote.
          if (id === root) continue;
          db.prepare("UPDATE OR IGNORE selection SET id=? WHERE id=?").run(
            root,
            id,
          );
          // Left over only when the path is already selected. Keeping it would
          // select the project again after the user removes it.
          db.prepare(
            "DELETE FROM selection WHERE id=? AND EXISTS (SELECT 1 FROM selection WHERE id=?)",
          ).run(id, root);
          db.prepare(
            "UPDATE OR IGNORE projects SET sourceId=? WHERE sourceId=?",
          ).run(root, id);
        }
        for (const [id, path] of workspaces) {
          db.prepare(
            "UPDATE OR IGNORE projects SET workspaceId=? WHERE workspaceId=?",
          ).run(path, id);
          db.prepare(
            "UPDATE assignments SET record=json_set(record, '$.workspaceId', ?) WHERE json_extract(record, '$.workspaceId')=?",
          ).run(path, id);
        }
      });
    },
    save(project: DuckyProject) {
      db.prepare(
        `INSERT INTO projects (id,sourceId,asanaProjectId,workspaceId,name,workspaceName,repository,asanaKind)
        VALUES ($id,$sourceId,$asanaProjectId,$workspaceId,$name,$workspaceName,$repository,$asanaKind)`,
      ).run(project);
    },
    rebind(project: DuckyProject) {
      db.prepare(
        `UPDATE projects SET sourceId=$sourceId, asanaProjectId=$asanaProjectId, workspaceId=$workspaceId,
        name=$name, workspaceName=$workspaceName, repository=$repository, asanaKind=$asanaKind WHERE id=$id`,
      ).run(project);
    },
    list() {
      return z
        .array(duckyProject)
        .parse(
          db
            .prepare(
              "SELECT projects.* FROM projects JOIN selection ON selection.id=projects.sourceId",
            )
            .all(),
        );
    },
    visible(catalog: SourceProject[]) {
      return this.list().flatMap((project) => {
        const current = catalog.find(
          (p) =>
            p.enabled &&
            p.id === project.sourceId &&
            p.repository === project.repository,
        );
        const ws = current?.workspaces.find(
          (w) => w.id === project.workspaceId,
        );
        return ws ? [{ ...project, workspaceName: ws.name }] : [];
      });
    },
  };
}
