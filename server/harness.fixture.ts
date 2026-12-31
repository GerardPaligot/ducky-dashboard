import assert from "node:assert/strict";
import { workbench } from "../shared/harness.fixture.ts";
import { type Harness } from "../shared/schema/harness.ts";
import { type SkillsAsked, type FoundSkill } from "./orchestrators/tools.ts";
import { type Services } from "./services.ts";

type World = {
  root: string;
  services: Services;
  post(path: string, body: unknown): Promise<{ status: number; body: unknown }>;
};

// The bots of a project start with the invented plugin. `found` says what the files of this
// computer have, for all accounts or by the account.
export async function withWorkbench(w: World, harness: Harness = workbench) {
  const plugin = {
    found: "there" as FoundSkill,
    byAccount: {} as Record<string, FoundSkill>,
    // Each question, in its order.
    asked: [] as SkillsAsked[],
    answer: undefined as (() => Promise<FoundSkill[]>) | undefined,
  };
  for (const tool of w.services.orchestrators)
    tool.skills ??= async (question: SkillsAsked) => {
      plugin.asked.push(question);
      if (plugin.answer) return plugin.answer();
      const of = plugin.byAccount[question.account ?? ""] ?? plugin.found;
      return question.names.map(() => of);
    };
  const save = async (next: Harness | null) => {
    const answer = await w.post("harness", { place: w.root, harness: next });
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
  };
  await save(harness);
  return { ...plugin, plugin, save };
}
