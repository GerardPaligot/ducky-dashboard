// Whether two bots have the same model. They then miss the same things more often.
import { botsOf } from "./bots.ts";
import { nameOf } from "./prices.ts";
import { type Bot, type BotSettings } from "./schema/bots.ts";
import { type Workflow } from "./schema/workflows.ts";
import { workflowOf } from "./workflows-bots.ts";

export type ModelSettings = Pick<
  BotSettings,
  "model" | "orchestrator" | "provider"
> &
  // Ducky does not know that of an old launch.
  Partial<Pick<BotSettings, "account">>;

// The model that agents with these settings used. Undefined when nobody knows it.
export type RealModel = (settings: ModelSettings) => string | undefined;

// Whether two starts get the same model, whatever it is. Without a choice, the tool and the
// account decide.
export const sameChoice = (a: ModelSettings, b: ModelSettings) =>
  a.provider === b.provider &&
  a.model === b.model &&
  (!!a.model || (a.orchestrator === b.orchestrator && a.account === b.account));

// The reasoning does not count. A model that nobody knows says nothing.
export function sameModel(
  a: ModelSettings,
  b: ModelSettings,
  realOf: RealModel,
) {
  if (sameChoice(a, b)) return true;
  const [one, other] = [realOf(a), realOf(b)];
  return !!one && !!other && nameOf(one) === nameOf(other);
}

// The bots of a review or a final check that have the model of an Implementer of their
// project.
export const sameModels = (
  bots: Bot[],
  workflows: Workflow[],
  realOf: RealModel,
) =>
  [...new Set(bots.map((b) => b.sourceId))].flatMap((sourceId) => {
    const own = botsOf(bots, sourceId);
    const { final, review = [] } = workflowOf(workflows, sourceId);
    const writers = own.filter((b) => b.kind === "implementer");
    return own
      .filter((b) => b.id === final || review.includes(b.id))
      .flatMap((bot) => {
        const as = writers.find((w) =>
          sameModel(bot.settings, w.settings, realOf),
        );
        return as ? [{ botId: bot.id, as: as.id }] : [];
      });
  });
