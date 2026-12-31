// What the page shows once Ducky took what the owner answered to a blocked agent or to the final
// check.
import { askingBlock, inOneMessage, isOfOwner } from "../../shared/blocked.ts";
import { type Block, type BlockEvent } from "../../shared/schema/blocks.ts";
import { type CheckEvent } from "../../shared/schema/checks.ts";
import { type ShownRun } from "../../shared/schema/workflows.ts";
import { resumedState } from "../../shared/workflows-runs.ts";

// The last block, once the owner answered it.
export function withAnswers(blocks: Block[], answers: string[]): Block[] {
  const { answer, events, ...block } = blocks.at(-1)!;
  const replies = answer?.answers ?? [];
  // One text for several questions stays one.
  const isEach = replies.length === answers.length;
  const sent: BlockEvent = {
    ...{ kind: "sent", at: new Date().toISOString(), by: "you" },
    text: isEach
      ? inOneMessage(
          replies.map(({ question }, i) => ({
            ...{ question, text: answers[i] },
            by: isOfOwner({ answer }, i, { answers }) ? undefined : "lead",
          })),
        )
      : answers[0],
    ...(isEach && { answers }),
    // The next check sends it.
    unsent: true,
    requestId: crypto.randomUUID(),
  };
  return [
    ...blocks.slice(0, -1),
    { ...block, answer, events: [...events, sent] },
  ];
}

// What the owner answered to the last final check, and what goes on then.
export const answered = (run: ShownRun, event: CheckEvent): ShownRun => ({
  ...run,
  checks: run.checks?.map((c, i, all) =>
    i === all.length - 1 ? { ...c, events: [...c.events, event] } : c,
  ),
  state: resumedState("final"),
  seen: undefined,
});

// The workflow, once the owner said that the agent has nothing left to do.
export function withNothingLeft(
  run: ShownRun,
  block: string,
  at: string,
): ShownRun {
  const open = askingBlock(run)?.block;
  if (open?.id !== block) return run;
  const over = { kind: "over", at, how: "on", check: "you" } as const;
  return {
    ...answered(run, { kind: "again", at, unchanged: true }),
    blocks: run.blocks!.map((b) =>
      b === open ? { ...b, events: [...b.events, over] } : b,
    ),
  };
}
