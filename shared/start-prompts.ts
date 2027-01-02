// The prompts of a start, as the form and the command show them before anything starts.
import { type Bot } from "./schema/bots.ts";
import { type ApprovedLaunch, type NextSteps } from "./schema/launch.ts";
import { author } from "./schema/workflows.ts";

// What the list says about a step. `other` does one that has no bot.
export const shown = <Id extends string>(
  id: Id,
  { bot, profile, prompt }: Pick<ApprovedLaunch, "bot" | "profile" | "prompt">,
  other?: typeof author,
) => ({ id, by: bot?.id ?? other, use: profile, prompt });

// Who can get the work back from the final check, and with which prompt. The author
// also gets what the owner answers.
export const sentBack = (final: NextSteps["final"]) =>
  !final
    ? []
    : (
        [
          ["findings", "Fix what is missing", final.findings],
          ["ci", "Fix CI", final.ci],
          [
            "author",
            final.findings && final.ci
              ? "Do what you answer"
              : "Finish the work",
            final.author,
          ],
        ] as const
      ).flatMap(([id, name, step]) =>
        step ? { ...shown(id, step, author), name } : [],
      );

export type Prompt = {
  id: string;
  name: string;
  text: string;
  // How many characters it has over its limit.
  excess: number;
};

// The prompt of a start and those of its next steps, in the order of the work.
export function promptsOf(
  start: string,
  limit: number,
  { local, open, review = [], fix, final, conflicts }: NextSteps = {},
  bots: Bot[] = [],
  // The prompt of the designer, when a design comes first.
  design?: string,
): Prompt[] {
  const nameOf = (id?: string) => bots.find((b) => b.id === id)?.name;
  const opening = { id: "open", name: "Open PR", text: open?.prompt };
  const all = [
    { id: "design", name: "Design", text: design },
    design === undefined
      ? { id: "start", name: "Start", text: start }
      : { id: "build", name: "Build", text: start },
    local ? { id: "commit", name: "Commit", text: local.prompt } : opening,
    ...review.map(({ bot, prompt }) => ({
      id: bot!.id,
      name: "Review · " + nameOf(bot?.id),
      text: prompt,
    })),
    { id: "fix", name: "Fix findings", text: fix?.prompt },
    ...(local ? [opening] : []),
    { id: "final", name: "Final check", text: final?.check.prompt },
    ...sentBack(final).map(({ id, name, prompt }) => ({
      id: "back-" + id,
      name: "Sent back · " + name,
      text: prompt,
    })),
    { id: "conflicts", name: "Fix conflicts", text: conflicts?.prompt },
  ];
  return all.flatMap(({ text, ...prompt }) =>
    text === undefined
      ? []
      : {
          ...prompt,
          text,
          excess: text.length - limit,
        },
  );
}
