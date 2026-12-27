import { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { botsOf } from "../shared/bots.ts";
import { type Bot } from "../shared/schema/bots.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { teamId, type CopyRequest } from "../shared/schema/team.ts";
import { offered, versionOf } from "../shared/team.ts";
import { setMerger } from "./final.fixture.ts";
import { type Orchestrator } from "./orchestrators/index.ts";
import {
  automatic,
  lead,
  uuid,
  world,
  type World,
} from "./workflows.fixture.ts";

export const architect = uuid(40);
export const assistant = uuid(41);

export const post = async (w: World, path: string, body: unknown) => {
  const answer = await w.post(path, body);
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
};

// What the owner sees of one place. Without who merges, nobody chose it there.
export function placeIn(
  { bots, limits, workflows }: Snapshot,
  sourceId: string,
) {
  const of = <T extends { sourceId: string }>(list: T[] = []) =>
    list.find((one) => one.sourceId === sourceId);
  return {
    bots: botsOf(bots, sourceId),
    workflow: of(workflows!.saved),
    rules: workflows!.rules!.filter((r) => r.sourceId === sourceId),
    limits: of(limits!.projects),
    merging: of(workflows!.merging),
  };
}

export const at = async (w: World, sourceId: string) =>
  placeIn(await w.read(), sourceId);

// What the form sends for what it shows. `edit` changes a bot, and leaves it out when it
// returns nothing.
export function requestFor(
  now: Snapshot,
  from: string,
  to: string,
  edit: (bot: Bot) => Partial<Bot> | undefined = () => ({}),
): CopyRequest {
  return {
    ...{ from, to, seen: versionOf(from, to, now) },
    bots: offered(from, to, now).flatMap((bot) => {
      const changed = edit(bot);
      if (!changed) return [];
      const { instructions, name, settings } = { ...bot, ...changed };
      const id = crypto.randomUUID();
      return [{ from: bot.id, id, instructions, name, settings }];
    }),
  };
}

export const asked = async (
  w: World,
  from: string,
  to: string,
  edit?: Parameters<typeof requestFor>[3],
) => requestFor(await w.read(), from, to, edit);

export const send = (w: World, request: unknown) =>
  w.post("team/copy", request);

export async function copy(
  w: World,
  from: string,
  to: string,
  edit?: Parameters<typeof requestFor>[3],
) {
  const request = await asked(w, from, to, edit);
  await post(w, "team/copy", request);
  return request;
}

export const without =
  (...ids: string[]) =>
  (bot: Bot) =>
    ids.includes(bot.id) ? undefined : {};

export const paseo = (w: World): Orchestrator =>
  w.services.orchestrators.find((o) => o.id === "paseo")!;

// Two requests get past their first checks before one of them is saved.
export function together(w: World) {
  const { accounts } = paseo(w);
  let waiting = 0;
  let open = () => {};
  const both = new Promise<void>((resolve) => (open = resolve));
  paseo(w).accounts = async (provider) => {
    if (++waiting === 2) open();
    await both;
    return accounts(provider);
  };
}

// A project that uses everything that a copy can take, and what it must not take.
export async function teamWorld(t: TestContext) {
  const w = await world(t, {
    ...{ ...automatic, review: [2, 5, 6].map(uuid), fix: uuid(3) },
    ...{ final: lead, ci: uuid(4), conflicts: uuid(4) },
  });
  const more: Bot[] = [
    {
      ...{ ...w.bots[0], id: architect, name: "Planner", kind: "architect" },
      ...{ picture: "turtle", format: "# Goal" },
      settings: {
        ...w.bots[0].settings,
        ...{ model: "sample-model", reasoning: "high" },
      },
    },
    {
      ...{ ...w.bots[0], id: assistant, name: "Guide", kind: "assistant" },
      ...{ instructions: "", createsIssues: true },
    },
  ];
  await post(w, "bots", { type: "save", bots: more });
  w.bots.push(...more);
  await post(w, "workflows", {
    ...{ type: "rule", sourceId: w.root, botId: uuid(5) },
    rule: { files: ["src/"], lines: 20 },
  });
  await w.limit({ type: "reviewers", sourceId: w.root, reviewers: 4 });
  await w.limit({ type: "project", sourceId: w.root, running: 2 });
  await setMerger(w, "lead");
  await post(w, "workflows", {
    ...{ type: "guard", sourceId: w.root, guarded: ["deploy/"] },
  });
  return w;
}

// My team, and another project that has nothing yet.
export async function withTeam(t: TestContext) {
  const w = await teamWorld(t);
  const { bots } = await copy(w, w.root, teamId);
  const other = (await w.addProject()).sourceId;
  // The bot of My team that is a copy of this one.
  const inTeam = (id: string) => bots.find((b) => b.from === id)!.id;
  return { w, other, inTeam };
}
