// What the service reads to write the prompts of a form or of `ducky start`.
import {
  type PromptReads,
  type Written,
  writePrompts,
} from "../shared/write-prompts.ts";
import {
  type PromptsRequest,
  type Unwritten,
} from "../shared/schema/prompts.ts";
import { teamFor, writeStart } from "../shared/start-build.ts";
import { type StartFacts } from "../shared/start-defaults.ts";
import { type Context } from "./context.ts";
import { Refusal } from "./refusal.ts";
import { startFacts, type StartReads } from "./start-facts.ts";

// The start that the command confirms, with the default branch of its project.
export const writtenStart = async (
  reads: Pick<StartReads, "base">,
  asked: Unwritten,
  facts: StartFacts,
) =>
  writeStart(asked, {
    ...facts,
    base: teamFor(asked, facts)
      ? (await reads.base(facts.project.id)).base
      : undefined,
  });

// The engine whose accepted proposal this launch writes, as `launchAsked` finds it.
async function accepted(
  { compassEngine, gardenEngine, lessonEngine }: Context,
  { lessons = "", requestId }: Unwritten["launch"],
) {
  const ids = [lessons, requestId] as const;
  return (
    lessonEngine.applying(...ids).lesson ??
    gardenEngine.applying(...ids).lesson ??
    (await compassEngine.applying(...ids)).lesson
  )?.value;
}

// The prompts of a form, from what the service knows now. It waits for no source, because the
// page asks at each change. The click checks each prompt again.
export async function promptsFor(
  ducky: Context,
  asked: PromptsRequest,
): Promise<Written> {
  const facts = startFacts(ducky, { waits: false });
  const reads: PromptReads = {
    overview: facts.overview,
    project: facts.project,
    // The prompt goes on without it. The click says why when it cannot.
    task: (id, task) =>
      facts.task(id, task).then(
        (found) => found.task,
        () => undefined,
      ),
    pull: async (id, number) =>
      (await facts.pulls(id)).prs.find((p) => p.number === number),
    base: async (id) => (await facts.base(id)).base,
    async accepted(view, launch) {
      const value = await accepted(ducky, launch);
      return value ? { ...view, lessons: { weekly: [], list: [value] } } : view;
    },
  };
  const written = await writePrompts(asked, reads);
  if ("problem" in written) throw new Refusal(409, written.problem);
  return written;
}
