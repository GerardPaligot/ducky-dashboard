import { tasksIn } from "../../services/index.ts";
import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { checkoutsIn } from "./checkouts.ts";
import { createParsed } from "./parsed.ts";
import { z } from "zod";
import { type AccountDefault } from "../../shared/schema/accounts.ts";
import { assignment, type Assignment } from "../../shared/schema/launch.ts";
import {
  duckyProject,
  type DuckyProject,
} from "../../shared/schema/projects.ts";
import { projectServices } from "../../shared/schema/services.ts";
import { profiles } from "../../shared/schema/profiles.ts";
import { publication, type Publication } from "../../shared/schema/publish.ts";
import { type GlobalRequest } from "../../shared/schema/runs.ts";
import { hasAgents } from "../../shared/services.ts";
import { hasCode, hasList, withOwnLists } from "../../shared/tasks.ts";
import {
  computers,
  garden,
  onThisMac,
  raiseFormat,
  raiseForUse,
  toolSince,
} from "./format.ts";
import { transaction } from "./transaction.ts";

// A checkout path, possibly prefixed with its host. Anything else is an old
// ID of the first tool.
const isPath = (column: string) =>
  `(${column} GLOB '/*' OR ${column} GLOB '*:/*')`;

const projectColumns = `(
  id TEXT PRIMARY KEY, sourceId TEXT NOT NULL, taskSource TEXT NOT NULL,
  workspaceId TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  workspaceName TEXT NOT NULL, repository TEXT NOT NULL,
  UNIQUE (sourceId, taskSource)
) STRICT`;

// What the other columns do not say about the services.
const storedServices = z.object({
  agents: projectServices.shape.agents.default({}),
  tasks: projectServices.shape.tasks.omit({ source: true }).default({}),
  code: projectServices.shape.code.omit({ repository: true }).default({}),
});

// The other projects say whether it is near a list of the owner, so no row keeps it.
const toRow = ({ ownLists: _, services, tasks, ...project }: DuckyProject) => ({
  ...project,
  taskSource: tasksIn(tasks).toText(tasks),
  services: JSON.stringify(storedServices.parse(services)),
});

function fromRow({ taskSource, services, ...row }: Record<string, unknown>) {
  const [tracker, ...parts] = z.string().parse(taskSource).split(":");
  const tasks = tasksIn({ tracker }).fromText(parts);
  // Null in a project of an older version.
  const stored = storedServices.parse(
    JSON.parse(z.string().nullable().parse(services) ?? "{}"),
  );
  return duckyProject.parse({
    ...row,
    tasks,
    services: {
      ...stored,
      tasks: { ...stored.tasks, source: tasks },
      code: { ...stored.code, repository: row.repository },
    },
  });
}

const toPublication = (row: Record<string, unknown>) =>
  publication.parse(JSON.parse(z.string().parse(row.record)));

export function openProjects(path: string) {
  const parsedLaunch = createParsed(assignment);
  const toLaunch = (row: Record<string, unknown>) =>
    parsedLaunch(row.requestId, row.record);
  const db = new DatabaseSync(path);
  const raiseFor = (project: DuckyProject) => {
    if (!hasAgents(project) || !hasCode(project) || !hasList(project))
      raiseFormat(db, onThisMac);
  };
  const hasColumn = (table: string, name: string) =>
    !!db
      .prepare("SELECT 1 FROM pragma_table_info(?) WHERE name = ?")
      .get(table, name);
  const backUp = (suffix: string) => {
    if (path !== ":memory:" && !existsSync(path + suffix))
      db.prepare("VACUUM INTO ?").run(path + suffix);
  };
  if (hasColumn("projects", "paseoProjectId")) {
    backUp(".before-orca");
    db.exec("ALTER TABLE projects RENAME COLUMN paseoProjectId TO sourceId");
  }
  if (hasColumn("projects", "asanaProjectId")) {
    backUp(".before-github");
    const kind = hasColumn("projects", "asanaKind") ? "asanaKind" : "'project'";
    // Launches refer to this table, so dropping it would fail otherwise. SQLite
    // ignores this setting inside a transaction.
    db.exec("PRAGMA foreign_keys = OFF");
    transaction(db, () =>
      db.exec(`
        CREATE TABLE rebuilt ${projectColumns};
        INSERT INTO rebuilt
          SELECT id, sourceId, 'asana:' || ${kind} || ':' || asanaProjectId,
            workspaceId, name, workspaceName, repository
          FROM projects;
        DROP TABLE projects;
        ALTER TABLE rebuilt RENAME TO projects;
      `),
    );
    db.exec("PRAGMA foreign_keys = ON");
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS selection (id TEXT PRIMARY KEY) STRICT;
    CREATE TABLE IF NOT EXISTS globalRuns (
      requestId TEXT PRIMARY KEY, digest TEXT NOT NULL, agentId TEXT
    ) STRICT;
    -- The starts whose tool did not confirm the name of the agent, with its hash.
    CREATE TABLE IF NOT EXISTS unnamed (
      requestId TEXT PRIMARY KEY, name TEXT NOT NULL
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
    CREATE TABLE IF NOT EXISTS projects ${projectColumns};
    CREATE TABLE IF NOT EXISTS accountDefaults (
      sourceId TEXT NOT NULL, orchestrator TEXT NOT NULL,
      provider TEXT NOT NULL, account TEXT NOT NULL,
      PRIMARY KEY (sourceId, orchestrator, provider)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS agentAccounts (
      agentId TEXT PRIMARY KEY, account TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS projectProblems (
      projectId TEXT NOT NULL, tool TEXT NOT NULL, since INTEGER NOT NULL,
      PRIMARY KEY (projectId, tool)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS publications (
      requestId TEXT PRIMARY KEY, agentId TEXT NOT NULL,
      previousUpdate TEXT NOT NULL, digest TEXT NOT NULL, record TEXT NOT NULL,
      UNIQUE (agentId, previousUpdate)
    ) STRICT;
  `);
  if (!hasColumn("projects", "services"))
    db.exec("ALTER TABLE projects ADD COLUMN services TEXT");
  for (const name of ["taskId", "askedAt", "profile"])
    if (!hasColumn("globalRuns", name))
      db.exec(`ALTER TABLE globalRuns ADD COLUMN ${name} TEXT`);
  return {
    ...checkoutsIn(db),
    globalRun(requestId: string) {
      return db
        .prepare("SELECT digest,agentId FROM globalRuns WHERE requestId=?")
        .get(requestId);
    },
    globalRuns() {
      return z
        .array(
          z.object({
            requestId: z.string(),
            agentId: z.string().nullable(),
            taskId: z.string().nullable(),
            // Absent for a run of an older version.
            askedAt: z.string().nullable(),
            profile: z.enum(profiles.map((p) => p.id)).nullable(),
          }),
        )
        .parse(
          db
            .prepare(
              "SELECT requestId,agentId,taskId,askedAt,profile FROM globalRuns ORDER BY rowid DESC",
            )
            .all(),
        );
    },
    reserveGlobal(request: GlobalRequest, digest: string, askedAt: string) {
      const { requestId, taskId, profile } = request;
      raiseForUse(db, profile);
      raiseFormat(db, toolSince(request));
      return (
        db
          .prepare(
            "INSERT INTO globalRuns(requestId,digest,taskId,askedAt,profile) VALUES (?,?,?,?,?) ON CONFLICT(requestId) DO NOTHING",
          )
          .run(requestId, digest, taskId ?? null, askedAt, profile).changes ===
        1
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
          "SELECT requestId, record FROM assignments WHERE projectId=? ORDER BY rowid DESC",
        )
        .all(projectId)
        .map(toLaunch);
    },
    // What an agent got after its launch. An index finds them, unlike a read of the project.
    messagesTo(agentId: string): Assignment[] {
      return db
        .prepare(
          "SELECT record FROM assignments WHERE json_extract(record, '$.existingAgentId')=?",
        )
        .all(agentId)
        .map((row) =>
          assignment.parse(JSON.parse(z.string().parse(row.record))),
        );
    },
    // The launches of one workflow. It parses no other one.
    launchesOfRun({ id, projectId }: { id: string; projectId: string }) {
      return db
        .prepare(
          `SELECT record FROM assignments WHERE projectId=?
            AND (requestId=? OR json_extract(record, '$.workflow')=?)`,
        )
        .all(projectId, id, id)
        .map((row) =>
          assignment.parse(JSON.parse(z.string().parse(row.record))),
        );
    },
    assignment(requestId: string) {
      const row = db
        .prepare("SELECT requestId, record FROM assignments WHERE requestId=?")
        .get(requestId);
      return row && toLaunch(row);
    },
    // What Ducky started without a click, from a plan or a workflow. Those of removed
    // projects too, because their agents still run.
    unattended(): Assignment[] {
      return db
        .prepare(
          "SELECT requestId, record FROM assignments WHERE json_extract(record, '$.planned') OR json_extract(record, '$.workflow') IS NOT NULL",
        )
        .all()
        .map(toLaunch);
    },
    // These launches, the latest first. It parses no other one.
    assignmentsOf(requestIds: string[]): Assignment[] {
      return this.launchesOf([], requestIds);
    },
    // The launches of these agents, and these launches, the latest first.
    launchesOf(agentIds: string[], requestIds: string[]): Assignment[] {
      return db
        .prepare(
          `SELECT requestId, record FROM assignments
            WHERE requestId IN (SELECT value FROM json_each(?))
              OR record ->> '$.agentId' IN (SELECT value FROM json_each(?))
            ORDER BY rowid DESC`,
        )
        .all(JSON.stringify(requestIds), JSON.stringify(agentIds))
        .map(toLaunch);
    },
    // Those on a pull request with one of these numbers, and with \`unended\`, every one that
    // did not end.
    launchesAbout(numbers: number[], unended: boolean): Assignment[] {
      return db
        .prepare(
          `SELECT requestId, record FROM assignments
            WHERE record ->> '$.prNumber' IN (SELECT value FROM json_each($numbers))
              OR ($unended AND coalesce(record ->> '$.ended', 0) = 0)`,
        )
        .all({ numbers: JSON.stringify(numbers), unended: Number(unended) })
        .map(toLaunch);
    },
    // Two projects can share a repository, and so its worktrees.
    allAssignments(): Assignment[] {
      return this.list().flatMap((p) => this.assignments(p.id));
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
      raiseForUse(db, record.profile);
      raiseFormat(db, toolSince(record));
      if (record.cleanup) raiseFormat(db, garden);
      if (record.computer) raiseFormat(db, computers);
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
    // The new agents that Ducky started, in any project or in none. Reading the whole
    // records would take much longer.
    starts: () =>
      z
        .array(
          z.object({
            requestId: z.string(),
            agentId: z.string().nullable(),
            prNumber: z.number().nullable(),
            // The hash of the name that its tool did not confirm.
            unnamed: z.string().nullable(),
          }),
        )
        .parse(
          db
            .prepare(
              `SELECT started.*, unnamed.name AS unnamed FROM (
                SELECT requestId, json_extract(record, '$.agentId') AS agentId,
                  json_extract(record, '$.prNumber') AS prNumber FROM assignments
                  WHERE json_extract(record, '$.existingAgentId') IS NULL
                UNION SELECT requestId, agentId, NULL FROM globalRuns
              ) started LEFT JOIN unnamed USING (requestId)`,
            )
            .all(),
        ),
    // The agents of these launches. Unlike `starts`, it does not read the others.
    agentsOf: (requestIds: string[]) =>
      z.array(z.object({ requestId: z.string(), agentId: z.string() })).parse(
        db
          .prepare(
            `SELECT requestId, record ->> '$.agentId' AS agentId FROM assignments
                WHERE requestId IN (SELECT value FROM json_each(?))
                  AND agentId IS NOT NULL`,
          )
          .all(JSON.stringify(requestIds)),
      ),
    expectName(requestId: string, hash: string) {
      db.prepare("INSERT OR REPLACE INTO unnamed VALUES (?,?)").run(
        requestId,
        hash,
      );
    },
    setNamed(requestId: string) {
      db.prepare("DELETE FROM unnamed WHERE requestId=?").run(requestId);
    },
    // Only for a launch that certainly reached no agent. It can then be retried.
    release(requestId: string) {
      transaction(db, () => {
        for (const table of ["assignments", "globalRuns", "unnamed"])
          db.prepare(`DELETE FROM ${table} WHERE requestId=?`).run(requestId);
      });
    },
    allPublications: (): Publication[] =>
      db
        .prepare("SELECT record FROM publications ORDER BY rowid")
        .all()
        .map(toPublication),
    // The latest request of each agent.
    lastPublications(): Publication[] {
      return db
        .prepare(
          `SELECT record FROM publications WHERE rowid IN
          (SELECT max(rowid) FROM publications GROUP BY agentId)`,
        )
        .all()
        .map(toPublication);
    },
    // The same, unless the code service has its work since.
    publications(): Publication[] {
      return this.lastPublications().filter((p) => !p.done);
    },
    publication(requestId: string): Publication | undefined {
      const row = db
        .prepare("SELECT record FROM publications WHERE requestId=?")
        .get(requestId);
      return row && toPublication(row);
    },
    // Null when the ID belongs to another request.
    previousPublication(requestId: string, digest: string) {
      const row = db
        .prepare("SELECT digest,record FROM publications WHERE requestId=?")
        .get(requestId);
      if (!row) return;
      return row.digest === digest ? toPublication(row) : null;
    },
    reservePublication(record: Publication, digest: string) {
      return (
        db
          .prepare(
            "INSERT INTO publications VALUES (?,?,?,?,?) ON CONFLICT DO NOTHING",
          )
          .run(
            record.requestId,
            record.agentId,
            record.previousUpdate,
            digest,
            JSON.stringify(record),
          ).changes === 1
      );
    },
    savePublication(record: Publication) {
      db.prepare("UPDATE publications SET record=? WHERE requestId=?").run(
        JSON.stringify(record),
        record.requestId,
      );
    },
    // Only for a request that certainly reached no agent.
    releasePublication(requestId: string) {
      db.prepare("DELETE FROM publications WHERE requestId=?").run(requestId);
    },
    prefersDraft(sourceId: string) {
      const row = db
        .prepare(
          `SELECT record FROM publications
          WHERE json_extract(record, '$.sourceId')=?
            AND json_extract(record, '$.draft') IS NOT NULL
          ORDER BY rowid DESC LIMIT 1`,
        )
        .get(sourceId);
      return !!row && !!toPublication(row).draft;
    },
    preferredAccount(
      sourceId: string,
      { orchestrator, provider }: Omit<AccountDefault, "sourceId" | "account">,
    ) {
      const row = db
        .prepare(
          "SELECT account FROM accountDefaults WHERE sourceId=? AND orchestrator=? AND provider=?",
        )
        .get(sourceId, orchestrator, provider);
      return row && z.string().parse(row.account);
    },
    preferAccount(value: AccountDefault) {
      const { sourceId, orchestrator, provider, account } = value;
      if (account) raiseFormat(db, toolSince(value));
      if (account)
        db.prepare(
          "INSERT OR REPLACE INTO accountDefaults VALUES (?,?,?,?)",
        ).run(sourceId, orchestrator, provider, account);
      else
        db.prepare(
          "DELETE FROM accountDefaults WHERE sourceId=? AND orchestrator=? AND provider=?",
        ).run(sourceId, orchestrator, provider);
    },
    // The account that Ducky last confirmed for an agent whose tool does not tell.
    agentAccount(agentId: string) {
      const row = db
        .prepare("SELECT account FROM agentAccounts WHERE agentId=?")
        .get(agentId);
      return row && z.string().parse(row.account);
    },
    rememberAccount(agentId: string, account?: string) {
      if (account)
        db.prepare("INSERT OR REPLACE INTO agentAccounts VALUES (?,?)").run(
          agentId,
          account,
        );
      else db.prepare("DELETE FROM agentAccounts WHERE agentId=?").run(agentId);
    },
    // Since when what the tools and Git answer does not fit the link of a project. With
    // a tool, since when only that one hides the project.
    problemSince(projectId: string, tool = ""): number | undefined {
      const row = db
        .prepare(
          "SELECT since FROM projectProblems WHERE projectId=? AND tool=?",
        )
        .get(projectId, tool);
      return row && z.number().parse(row.since);
    },
    // Whether it is a new one.
    startProblem: (projectId: string, since: number, tool = "") =>
      db
        .prepare(
          "INSERT INTO projectProblems VALUES (?,?,?) ON CONFLICT DO NOTHING",
        )
        .run(projectId, tool, since).changes === 1,
    endProblem(projectId: string, tool = "") {
      db.prepare(
        "DELETE FROM projectProblems WHERE projectId=? AND tool=?",
      ).run(projectId, tool);
    },
    // The projects that have one.
    inDoubt: () =>
      z.array(z.object({ sourceId: z.string(), repository: z.string() })).parse(
        db
          .prepare(
            `SELECT DISTINCT sourceId, repository FROM projects
              JOIN projectProblems ON projectId = id`,
          )
          .all(),
      ),
    close: () => db.close(),
    // The projects in Ducky, always in the same order.
    enabled() {
      return new Set(
        db
          .prepare("SELECT id FROM selection ORDER BY id")
          .all()
          .map((row) => z.string().parse(row.id)),
      );
    },
    enable(id: string) {
      db.prepare("INSERT OR IGNORE INTO selection VALUES (?)").run(id);
    },
    // Its links, bots, workflow and launches stay for when it is added again.
    disable(id: string) {
      db.prepare("DELETE FROM selection WHERE id=?").run(id);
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
      transaction(db, () => {
        for (const [id, root] of roots) {
          // A tool can use the path as the ID of a project without a remote.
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
      raiseFor(project);
      db.prepare(
        `INSERT INTO projects (id,sourceId,taskSource,workspaceId,name,workspaceName,repository,services)
        VALUES ($id,$sourceId,$taskSource,$workspaceId,$name,$workspaceName,$repository,$services)`,
      ).run(toRow(project));
    },
    // An older version showed the crashes of an app, and needs it after a return. Nothing
    // else here reads it.
    rebind(project: DuckyProject) {
      raiseFor(project);
      db.prepare(
        `UPDATE projects SET sourceId=$sourceId, taskSource=$taskSource, workspaceId=$workspaceId,
        name=$name, workspaceName=$workspaceName, repository=$repository,
        services=CASE WHEN services ->> '$.crashes' IS NULL THEN $services
          ELSE json_set($services, '$.crashes', json(services -> '$.crashes')) END
        WHERE id=$id`,
      ).run(toRow(project));
    },
    list() {
      return withOwnLists(
        db
          .prepare(
            "SELECT projects.* FROM projects JOIN selection ON selection.id=projects.sourceId",
          )
          .all()
          .map(fromRow),
      );
    },
    // Those of removed projects too, which `list` leaves out.
    all() {
      return withOwnLists(
        db.prepare("SELECT * FROM projects").all().map(fromRow),
        this.list(),
      );
    },
  };
}
