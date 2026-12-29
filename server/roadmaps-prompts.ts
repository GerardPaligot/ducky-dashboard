import { type Bot } from "../shared/schema/bots.ts";
import { type ApprovedLaunch } from "../shared/schema/launch.ts";
import { profileOf } from "../shared/schema/profiles.ts";
import { stepNames } from "../shared/workflows-words.ts";

// Every prompt that one step can send, in the order of the work.
export function promptsOf(
  { bot, designer, profile, prompt, workflow }: ApprovedLaunch,
  bots: Bot[],
) {
  const nameOf = (id?: string) => bots.find((b) => b.id === id)?.name;
  const {
    local,
    open,
    review = [],
    fix,
    update,
    final,
    conflicts,
  } = workflow ?? {};
  const opening = open ? [{ title: stepNames.open, prompt: open.prompt }] : [];
  const titled = (title: string, name?: string) =>
    name ? `${name} · ${title}` : title;
  return [
    ...(designer
      ? [
          {
            title: titled("Design", nameOf(designer.bot?.id)),
            prompt: designer.prompt,
          },
        ]
      : []),
    {
      title: titled(profileOf(profile).use, nameOf(bot?.id) ?? "The agent"),
      prompt,
    },
    ...(local ? [{ title: stepNames.commit, prompt: local.prompt }] : opening),
    ...review.map((r) => ({
      title: titled(profileOf(r.profile).use, nameOf(r.bot?.id)),
      prompt: r.prompt,
    })),
    ...(fix
      ? [
          {
            title: titled(stepNames.fix, nameOf(fix.bot?.id)),
            prompt: fix.prompt,
          },
        ]
      : []),
    ...[update?.fixer, update?.author].flatMap((step) =>
      step
        ? {
            title: titled(stepNames.update, nameOf(step.bot?.id)),
            prompt: step.prompt,
          }
        : [],
    ),
    ...(local ? opening : []),
    ...(final
      ? [
          {
            title: titled(stepNames.final, nameOf(final.check.bot?.id)),
            prompt: final.check.prompt,
          },
          ...[final.author, final.findings, final.ci].flatMap((step) =>
            step
              ? {
                  title: titled(
                    "Finish what the final check sends back",
                    nameOf(step.bot?.id),
                  ),
                  prompt: step.prompt,
                }
              : [],
          ),
        ]
      : []),
    ...(conflicts
      ? [
          {
            title: titled(stepNames.conflicts, nameOf(conflicts.bot?.id)),
            prompt: conflicts.prompt,
          },
        ]
      : []),
  ];
}
