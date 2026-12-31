import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { topicOf } from "../shared/roadmaps.ts";
import {
  type RoadmapRequest,
  type ShownRoadmap,
  type ShownStep,
  type Until,
} from "../shared/schema/roadmaps.ts";
import { type LeadWorld } from "./roadmaps.fixture.ts";

type Answer = { status: number; body: any };

export const accepted = ({ body, status }: Answer) =>
  assert.equal(status, 200, JSON.stringify(body));

export const refusedWith = ({ body, status }: Answer, text: RegExp) => {
  assert.equal(status, 409, JSON.stringify(body));
  assert.match(JSON.stringify(body), text);
};

// The plans of a project by their names, in a world where a lead proposes them.
export const several = (l: LeadWorld) => {
  const isAnswer = ({ state }: ShownRoadmap) =>
    state.kind === "proposed" || state.kind === "refused";
  const all = async () => (await l.w.read()).roadmaps!;
  const find = async (name: string, answer = false) =>
    (await all()).findLast(
      (r) => (r.name ?? "Plan") === name && isAnswer(r) === answer,
    );
  const p = {
    all,
    plan: async (name: string) => (await find(name))!,
    proposal: async (name: string) => (await find(name, true))!,
    async step(name: string, n: number): Promise<ShownStep> {
      const { steps } = await p.plan(name);
      return steps.find((s) => s.key === "step-" + n)!;
    },
    // "Speed: 1 working, 2 waiting"
    async states(name: string) {
      const { steps } = await p.plan(name);
      return steps
        .map((s) => s.key.replace("step-", "") + " " + s.state.kind)
        .join(", ");
    },
    // What a step waits for in the plan with this name.
    async waits(name: string, n: number, until: Until = "merged") {
      const plan = topicOf(await p.plan(name));
      return { afterPlans: [{ plan, step: "step-" + n, until }] };
    },
    async propose(name: string, steps: object[], rest: object = {}) {
      accepted(await l.propose(steps, { name, ...rest }));
    },
    async version(name: string, steps: object[]) {
      const changes = topicOf(await p.plan(name));
      accepted(await l.propose(steps, { changes }));
    },
    async approve(name: string) {
      const { id, version } = await p.proposal(name);
      return l.send({ type: "approve", id, version });
    },
    async run(name: string, steps: object[]) {
      await p.propose(name, steps);
      accepted(await p.approve(name));
      await l.look();
    },
    async act(name: string, type: "stop" | "dismiss") {
      accepted(await l.send({ type, id: (await p.plan(name)).id }));
    },
    async solve(name: string, n: number, type: "retry" | "leave" | "without") {
      const { id } = await p.plan(name);
      const { launchId } = await p.step(name, n);
      return l.send({ type, id, launchId } as RoadmapRequest);
    },
  };
  return p;
};

// The plans as the database has them.
export function recordsOf(path: string): Record<string, any>[] {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return db
      .prepare("SELECT record FROM roadmaps ORDER BY rowid")
      .all()
      .map((row) => JSON.parse(String(row.record)));
  } finally {
    db.close();
  }
}
