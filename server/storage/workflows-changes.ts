import { lastCheck } from "../../shared/final.ts";
import { openChoice } from "../../shared/reviewer-choice.ts";
import { type Block } from "../../shared/schema/blocks.ts";
import { type Check, type CheckEvent } from "../../shared/schema/checks.ts";
import { type Later } from "../../shared/schema/later.ts";
import { type ReviewerChoice } from "../../shared/schema/reviewer-choice.ts";
import { type Run } from "../../shared/schema/workflows.ts";
import { resumedState } from "../../shared/workflows-runs.ts";

const isWaiting = ({ dismissed, state }: Run) =>
  !dismissed && state.kind === "waiting";

// How a workflow changes, whatever keeps it.
export const runChanges = ({
  get,
  replace,
}: {
  get: (id: string) => Run | undefined;
  replace: (run: Run) => void;
}) => {
  // Changes the question about the reviewers that waits for an answer.
  const changeChoice = (
    id: string,
    choiceId: string,
    change: Pick<ReviewerChoice, "answer" | "failed" | "since">,
  ) => {
    const known = get(id);
    const open = known && isWaiting(known) && openChoice(known);
    if (!open || open.id !== choiceId) return false;
    const choices = [...known.choices!.slice(0, -1), { ...open, ...change }];
    replace({ ...known, choices });
    return true;
  };
  return {
    // Never one that ended. Only `resume` brings one back.
    change(id: string, value: Omit<Partial<Run>, "id">) {
      const known = get(id);
      if (known && !known.dismissed && known.state.kind !== "stopped")
        replace({ ...known, ...value });
    },
    // Adds a final check that starts next. It takes the place of one that never started.
    addCheck(id: string, value: Check) {
      const known = get(id);
      if (!known || known.dismissed || known.state.kind === "stopped") return;
      const others = (known.checks ?? []).filter(
        (c) => c.requestId !== value.requestId,
      );
      replace({ ...known, checks: [...others, value] });
    },
    // The answer of the agent of the last check, once.
    answer(id: string, requestId: string, answer: Check["answer"]) {
      const known = get(id);
      const last = known && lastCheck(known);
      if (last?.requestId === requestId && !last.answer)
        replace({
          ...known!,
          checks: [...known!.checks!.slice(0, -1), { ...last, answer }],
        });
    },
    // What happened after the last check, unless something else happened since `seen`.
    // Only a merge can still happen to a run that ended. `after` takes its place at once.
    note(
      id: string,
      seen: Check,
      event: CheckEvent,
      more?: Partial<Run>,
      after?: Check,
    ) {
      const known = get(id);
      const last = known && lastCheck(known);
      if (
        !known ||
        JSON.stringify(last) !== JSON.stringify(seen) ||
        (event.kind !== "merged" &&
          (known.dismissed || known.state.kind === "stopped"))
      )
        return false;
      const check = { ...seen, events: [...seen.events, event] };
      replace({
        ...known,
        ...more,
        checks: [
          ...known.checks!.slice(0, -1),
          check,
          ...(after ? [after] : []),
        ],
      });
      return true;
    },
    // Adds a question about the reviewers, before anything is sent. Only one waits at a time.
    addChoice(id: string, value: ReviewerChoice) {
      const known = get(id);
      if (!known || !isWaiting(known) || openChoice(known)) return;
      replace({ ...known, choices: [...(known.choices ?? []), value] });
    },
    // The answer of the Chief of Staff, once. False when nothing waits for it any more.
    answerChoice: (
      id: string,
      choiceId: string,
      answer: NonNullable<ReviewerChoice["answer"]>,
    ) => changeChoice(id, choiceId, { answer }),
    // Why it did not choose.
    failChoice: (id: string, choiceId: string, failed: string) =>
      changeChoice(id, choiceId, { failed }),
    // Since when the time for the answer runs. Without `since`, it does not run.
    clockChoice: (id: string, choiceId: string, since?: string) =>
      changeChoice(id, choiceId, { since }),
    // Adds a blocked agent, before anybody looks at it.
    addBlock(id: string, value: Block) {
      const known = get(id);
      if (!known || known.dismissed || known.state.kind === "stopped") return;
      const blocks = [...(known.blocks ?? []), value];
      // The owner asked for one message.
      replace({ ...known, blocks, again: undefined });
    },
    // Changes the last blocked agent, unless something else happened to it since `seen`.
    changeBlock(id: string, seen: Block, value: Block, more?: Partial<Run>) {
      const known = get(id);
      if (
        !known ||
        known.dismissed ||
        known.state.kind === "stopped" ||
        JSON.stringify(known.blocks?.at(-1)) !== JSON.stringify(seen)
      )
        return false;
      const blocks = [...known.blocks!.slice(0, -1), value];
      replace({ ...known, ...more, blocks });
      return true;
    },
    // Also for one that is over, because the owner tries it after the merge.
    setTried(id: string, requestId: string) {
      const known = get(id);
      if (!known) return;
      const tried = new Date().toISOString();
      replace({
        ...known,
        checks: known.checks?.map((c) =>
          c.requestId === requestId ? { ...c, tried } : c,
        ),
      });
    },
    // How long the question of the last check waits for the owner.
    setLater(id: string, requestId: string, later?: Later) {
      const known = get(id);
      if (!known) return;
      replace({
        ...known,
        checks: known.checks?.map((c) =>
          c.requestId === requestId ? { ...c, later } : c,
        ),
      });
    },
    // Also for one that stopped, because its reviewers go on.
    review(id: string, reviews: Run["reviews"]) {
      const known = get(id);
      if (known) replace({ ...known, reviews });
    },
    // Never one that the owner stopped, because that one is dismissed.
    // With `again`, the agent that stopped gets a message to go on.
    resume(id: string, again?: true) {
      const known = get(id);
      if (!known || known.dismissed || known.state.kind !== "stopped") return;
      const { step, at } = known.state;
      replace({
        ...known,
        state: resumedState(step),
        resumed: known.resumed ?? at ?? known.createdAt,
        // What waits for the last commit has its whole time again.
        ...{ unsure: undefined, seenHead: undefined, restored: undefined },
        ...{ continuedAt: new Date().toISOString(), waits: undefined },
        again,
      });
    },
    // Remembers whether the pull request of a stopped one is closed.
    markClosed(id: string, closed: boolean) {
      const known = get(id);
      if (
        known?.state.kind === "stopped" &&
        !known.dismissed &&
        !!known.state.closed !== closed
      )
        replace({
          ...known,
          state: { ...known.state, closed: closed || undefined },
        });
    },
    dismiss(id: string) {
      const known = get(id);
      if (known && known.state.kind !== "waiting")
        replace({ ...known, dismissed: true });
    },
    // Takes a ready one out of what needs the owner. It still watches for conflicts.
    see(id: string) {
      const known = get(id);
      if (known?.state.kind === "ready") replace({ ...known, seen: true });
    },
  };
};
