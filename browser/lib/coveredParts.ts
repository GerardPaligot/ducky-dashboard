import { partOf } from "../../shared/parts.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { allParts, listParts, type Part } from "../../shared/schema/parts.ts";
import { type Workflow } from "../../shared/schema/workflows.ts";
import { botsAt, comparesDesign, useAt } from "../../shared/workflows-bots.ts";

// The reviewers whose part the Architect of the same workflow can review. Undefined when
// there is nothing to say.
export function coveredBy(workflow: Workflow, bots?: Bot[]) {
  const reviewers = botsAt("review", workflow, bots);
  const architect = reviewers.find((bot) => comparesDesign(bot.kind));
  const partIn = (bot: Bot) => partOf(useAt("review", bot.kind));
  const covered = reviewers.filter(partIn);
  if (!architect || !covered.length) return;
  const parts: Part[] = allParts.filter((part) =>
    covered.some((bot) => partIn(bot) === part),
  );
  return {
    architect,
    bots: covered,
    parts,
    // What the click saves: the other reviewers, in their order.
    left: reviewers.filter((bot) => !covered.includes(bot)).map((b) => b.id),
    text: `${architect.name} now also reviews ${listParts(parts)}.`,
    button: `Take ${listParts(covered.map((b) => b.name))} out of the reviews`,
  };
}
