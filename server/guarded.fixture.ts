import assert from "node:assert/strict";
import { type Bot } from "../shared/schema/bots.ts";
import { uuid, type World } from "./workflows.fixture.ts";

export const guardian = uuid(50);

// Adds the bot that reviews the security to a project, and to its workflow.
export async function guarded(w: Pick<World, "bots" | "post" | "workflow">) {
  const bot: Bot = {
    ...{ ...w.bots[1], id: guardian, name: "Guardian", kind: "guardian" },
  };
  w.bots.push(bot);
  await w.post("bots", { type: "save", bots: [bot] });
  w.workflow.review = [...(w.workflow.review ?? []), guardian];
  const saved = await w.post("workflows", {
    ...{ type: "save", workflow: w.workflow },
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
}
