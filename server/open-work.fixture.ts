// What `historyWorld` leaves out: in each project, the work that is open and what its bots
// found. So a refresh reaches every list that it reads by project or by record.
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { answering } from "../shared/schema/blocks.ts";
import { bot } from "../shared/schema/bots.ts";
import { approving, merging } from "../shared/schema/checks.ts";
import { compass, compassTest } from "../shared/schema/compass.ts";
import { completion } from "../shared/schema/completions.ts";
import { design } from "../shared/schema/designs.ts";
import { gardenCleanup, gardenLook } from "../shared/schema/garden.ts";
import { learnedRule, ruleLook } from "../shared/schema/learned-rules.ts";
import { lesson } from "../shared/schema/lessons.ts";
import { localFinding, reviewPlace } from "../shared/schema/local.ts";
import { ownQuestion, ownStart } from "../shared/schema/own-bots.ts";
import { checkProof } from "../shared/schema/proofs.ts";
import { publication } from "../shared/schema/publish.ts";
import { roadmap } from "../shared/schema/roadmaps.ts";
import { reviewRule } from "../shared/schema/rules.ts";
import { talk } from "../shared/schema/talks.ts";
import { following } from "../shared/schema/team.ts";
import { workflow } from "../shared/schema/workflows.ts";
import { type historyWorld } from "./history.fixture.ts";

type World = ReturnType<typeof historyWorld>;

export function withOpenWork(world: World) {
  const db = new DatabaseSync(world.dbPath);
  // The record is the last column of each of these tables.
  const put = (
    table: string,
    keys: (string | number)[],
    schema: { parse(value: unknown): unknown },
    value: object,
  ) =>
    db
      .prepare(
        `INSERT OR REPLACE INTO ${table} VALUES (${"?,".repeat(keys.length)}?)`,
      )
      .run(...keys, JSON.stringify(schema.parse(value)));
  const at = new Date().toISOString();
  const commit = "a".repeat(40);

  for (const [i, project] of world.projects.entries()) {
    const { id: projectId, root: sourceId, repository } = project;
    const agentId = "agent-" + i;
    const taskId = (n: number) => `${repository}#${n}`;
    const own = (
      table: string,
      schema: { parse(value: unknown): unknown },
      value: object,
    ) => {
      const id = randomUUID();
      put(table, [id, projectId], schema, {
        ...{ id, projectId, createdAt: at, ...value },
      });
      return id;
    };

    // The bots and the choices of the project.
    const botId = randomUUID();
    const settings = {
      ...{ orchestrator: "orca", account: "acc-1", provider: "claude" },
      ...{ model: "opus", reasoning: "high" },
    };
    put("bots", [botId], bot, {
      ...{ id: botId, sourceId, name: "Reviewer", picture: "cat" },
      ...{ kind: "reviewer", settings, instructions: "", comments: true },
    });
    const choices = [
      ["workflows", workflow, { on: true, openPR: true, review: [botId] }],
      ["reviewPlaces", reviewPlace, { in: "ducky", summary: true }],
      ["merging", merging, { by: "lead", guarded: [] }],
      ["answering", answering, { by: "lead" }],
      ["approving", approving, { by: "lead" }],
      ["follows", following, { bots: [] }],
    ] as const;
    for (const [table, schema, value] of choices)
      put(table, [sourceId], schema, { sourceId, ...value });
    put("reviewRules", [botId], reviewRule, {
      sourceId,
      botId,
      when: "always",
    });

    // A workflow with a blocked agent, what its reviewer found and its message.
    const found = db
      .prepare(
        "SELECT id FROM workflowRuns WHERE record ->> '$.projectId'=? AND record ->> '$.dismissed' IS NULL",
      )
      .get(projectId);
    const runId = String(found!.id);
    const block = {
      ...{ id: randomUUID(), step: "review", agentId, updatedAt: at, at },
      ...{ said: "Which one?", why: "It asks.", events: [] },
    };
    db.prepare(
      "UPDATE workflowRuns SET record=json_set(record, '$.blocks', json(?)) WHERE id=?",
    ).run(JSON.stringify([block]), runId);
    const reviewer = randomUUID();
    put("localFindings", [reviewer + ".1", runId], localFinding, {
      ...{ id: reviewer + ".1", runId, reviewer, at, commit },
      ...{ type: "fix", text: "Invented." },
    });
    const requestId = randomUUID();
    put("checkProofs", [runId], checkProof, {
      ...{ runId, requestId, at, commit, rows: [] },
    });
    put("publications", [runId, agentId, at, "d"], publication, {
      ...{ requestId: runId, agentId, sourceId, draft: true },
      ...{ status: "started", createdAt: at, previousUpdate: at },
    });

    // A task without a pull request that is open, and one that ended today.
    const finished = { kind: "finished", at, result: "Invented." };
    const over = { kind: "over", at, reason: "Newer work." };
    const [open] = [[finished], [finished, over]].map((events, n) => {
      const id = randomUUID();
      put("completions", [id], completion, {
        ...{ id, projectId, taskId: taskId(1 + n), title: "Task" },
        ...{ createdAt: at, events },
      });
      return id;
    });
    // A design that nobody decided about. Then a conversation about each of the three.
    const [designId, work] = [randomUUID(), randomUUID()];
    put("designs", [designId], design, {
      ...{ id: designId, projectId, taskId: taskId(3), title: "Task" },
      ...{ path: "specs/task.md", createdAt: at, bots: [] },
      build: {
        ...{ requestId: work, projectId, taskId: taskId(3), profile: "auto" },
        ...{ orchestrator: "orca", provider: "claude", instructions: "" },
        prompt: "Do the invented work.",
      },
    });
    for (const about of [runId, open, work]) {
      const id = randomUUID();
      put("talks", [id, about], talk, {
        ...{ id, work: about, projectId, title: "Task", at },
        ...{ orchestrator: "orca", actions: [] },
      });
    }
    const roadmapId = randomUUID();
    put("roadmaps", [roadmapId], roadmap, {
      ...{ id: roadmapId, projectId, createdAt: at, version: "v" },
      ...{ state: { kind: "running", at }, steps: [] },
    });

    // What the bots of the project found.
    const state = { kind: "proposed", at };
    const look = own("gardenLooks", gardenLook, { pulls: [], read: at, state });
    own("gardenCleanups", gardenCleanup, {
      ...{ look, state, kind: "comment", title: "Old", wrong: "It is old." },
      ...{ what: "Remove it.", gain: "Less.", risk: "None." },
      places: [{ file: "src/app.ts", line: 3 }],
    });
    const lines = { goals: [], questions: [], principles: [] };
    own("compassProposals", compass, { state, ...lines });
    own("compassTests", compassTest, {
      ...{ version: "v", text: "Text", from: "v", cases: [] },
      state: { kind: "writing" },
    });
    const learnt = own("lessons", lesson, { pulls: [], rules: [], state });
    const count = { pulls: [], comments: [] };
    const rule = own("learnedRules", learnedRule, {
      ...{ lesson: learnt, pull: 1, commit, mergedAt: at },
      ...{ subjects: ["code"], before: count },
    });
    put("ruleLooks", [learnt, rule], ruleLook, {
      ...{ lesson: learnt, rule, at, ...count },
    });
    own("ownQuestions", ownQuestion, {
      ...{
        events: [1],
        bots: [],
        subjects: {},
        state: { kind: "working", at },
      },
    });
    own("ownStarts", ownStart, {
      ...{ botId, on: "project", by: "chief", why: "Invented.", events: [1] },
      ...{ causes: [], state: { kind: "asks" } },
    });
  }
  db.close();
  return world;
}
