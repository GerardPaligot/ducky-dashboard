// Two scenes of `outages.test.ts`: the agents that learn how the owner works.
import assert from "node:assert/strict";
import { type TestContext } from "node:test";
import { compassAgentPath } from "../shared/compass.ts";
import { type Bot } from "../shared/schema/bots.ts";
import { garden, goalsText, many, principlesText } from "./compass.fixture.ts";
import { keyOf } from "./final.fixture.ts";
import {
  thread,
  uuid,
  world as workflows,
  type World as Work,
} from "./workflows.fixture.ts";

// What each route is asked. The key is the one of an agent, or the cookie of a device.
type Asked = [route: string, path: string, headers?: Record<string, string>];

export type Scene = {
  w: Pick<Work, "dbPath" | "services" | "state">;
  asked: Asked[];
};

export const bearer = (key: string) => ({ authorization: "Bearer " + key });

export const everything: Asked = ["/api/snapshot", "/api/snapshot"];

// An agent learns from the reviews.
export async function inLesson(t: TestContext): Promise<Scene> {
  const w = await workflows(t);
  const mergedAt = new Date().toISOString();
  w.services.readMergedTimes = async () =>
    [200, 201, 202].map((number) => ({ number, mergedAt }));
  w.services.readFindings = async () => ({
    head: "",
    threads: [thread(1, { at: mergedAt, resolved: true, fix: "a".repeat(7) })],
  });
  const teacher: Bot = {
    ...{ ...w.bots[0], id: uuid(40), name: "Mole", kind: "assistant" },
  };
  for (const [path, body] of [
    ["bots", { type: "save", bots: [teacher] }],
    ["lessons", { type: "learn", projectId: w.project.id }],
  ] as const) {
    const answer = await w.post(path, body);
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
  }
  const [, key] = /Bearer ([\w-]{43})"/.exec(w.state.started.at(-1)!.prompt)!;
  return {
    w,
    asked: [["/api/lesson", "/api/lesson", bearer(key)], everything],
  };
}

// An agent reads what the owner decided, to propose principles.
export async function inCompass(t: TestContext): Promise<Scene> {
  const g = await garden(t);
  g.files({
    "docs/principles.md": principlesText,
    "docs/goals.md": goalsText,
  });
  g.decided(many(6));
  const { status, body } = await g.propose();
  assert.equal(status, 200, JSON.stringify(body));
  const key = bearer(keyOf(g.compassAgents()[0].prompt));
  return {
    w: g,
    asked: [
      ["/api/compass", "/api/compass?project=" + g.projectId],
      [compassAgentPath, compassAgentPath, key],
      everything,
    ],
  };
}
