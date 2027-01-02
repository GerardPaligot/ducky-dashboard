// Where the agent of a start runs, and with which tool, account and model. Each option of the
// command changes one part, as the form of the page does.
import { type ComputerId } from "../../shared/places.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import {
  orchestratorId,
  orchestratorNames,
} from "../../shared/schema/tools.ts";
import {
  accountAsked,
  accountSent,
  accountThere,
  usualComputer,
  whyNoAccount,
  type Setup,
} from "../../shared/start-build.ts";
import { nameOf, placesOf } from "../../shared/state/computers.ts";
import { toolName } from "../../shared/tool-names.ts";
import { Refusal } from "../refusal.ts";
import { type StartReads } from "../start-facts.ts";
import { named, setupLine } from "./common.ts";

// The computer that the owner named. Without a name, where the form would start it.
export function computerAsked(
  overview: Snapshot,
  { sourceId }: DuckyProject,
  wanted: string | undefined,
  pr?: PR,
): ComputerId | undefined {
  if (!wanted) return usualComputer(overview, sourceId, pr);
  const all = placesOf(overview, sourceId).map((computer) => ({
    id: computer ?? "this",
    name: nameOf(overview, computer) ?? "this computer",
    computer,
  }));
  return named(all, wanted, "computer with this project").computer;
}

// A bot has its own, and each option changes one part as the form does.
export async function setupOf(
  reads: StartReads,
  project: DuckyProject,
  bot: Pick<Bot, "id" | "settings">,
  asked: {
    account?: string;
    model?: string;
    reasoning?: string;
    tool?: string;
  },
  computer?: ComputerId,
) {
  const own: Setup = bot.settings;
  let setup: Setup = { ...own };
  if (asked.tool) {
    const wanted = asked.tool.toLowerCase();
    const orchestrator = orchestratorId.options.find((one) =>
      [one, orchestratorNames[one].toLowerCase()].includes(wanted),
    );
    if (orchestrator) setup = { ...setup, orchestrator };
    else {
      const { tools } = await reads.tools(setup, computer);
      const provider = named(tools, asked.tool, "tool").id;
      // A model of one provider says nothing about another one.
      if (provider !== setup.provider)
        setup = { orchestrator: setup.orchestrator, provider };
    }
  }
  const more = { project: project.sourceId, computer };
  const first = accountAsked(setup, { bot: own, computer });
  const answer = await reads.accounts(setup, {
    ...more,
    ...(first.bots && { account: first.bots, bot: bot.id }),
  });
  const picked =
    asked.account &&
    named(answer.accounts, asked.account, `account of ${toolName(setup)}`).id;
  const about = picked
    ? accountAsked(setup, { bot: own, computer, picked })
    : first;
  const account = accountThere(answer, about);
  if (!account) throw new Refusal(409, whyNoAccount(setup, answer, picked));
  const sent = accountSent(account.id, about);
  let modelName: string | undefined;
  if (asked.model || asked.reasoning || setup.model) {
    const models = await reads.models(setup, { account: account.id, computer });
    const found = asked.model
      ? models.find((m) =>
          [m.id, m.model].some(
            (one) => one.toLowerCase() === asked.model!.toLowerCase(),
          ),
        )
      : models.find((m) => m.id === setup.model);
    if (asked.model && !found)
      throw new Refusal(
        404,
        models.length
          ? `${toolName(setup)} has no model ${asked.model}. Choose one of these: ${models.map((m) => m.model).join(", ")}.`
          : "This tool gives no list of models.",
      );
    if (asked.model)
      setup = {
        ...{ ...setup, model: found!.id },
        // A level counts only for its own model.
        reasoning: found!.thinkingOptionIds.includes(setup.reasoning ?? "")
          ? setup.reasoning
          : undefined,
      };
    if (asked.reasoning) {
      const levels = found?.thinkingOptionIds ?? [];
      const level = levels.find(
        (l) => l.toLowerCase() === asked.reasoning!.toLowerCase(),
      );
      if (!level)
        throw new Refusal(
          404,
          levels.length
            ? `${found!.model} has no reasoning level ${asked.reasoning}. Choose one of these: ${levels.join(", ")}.`
            : "Choose a model with --model first, because the default one has no list of levels.",
        );
      setup = { ...setup, reasoning: level };
    }
    modelName = found?.model;
  }
  const value: Setup = { ...setup, account: sent };
  return {
    ...{ value, account },
    line: setupLine(value, { account: account.name, model: modelName }),
  };
}
