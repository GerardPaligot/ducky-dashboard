// Which words of the owner are corrections of a bot, which ones a rule has already, and
// "Never again". `choices.ts` finds them in the work.
import {
  type LessonCorrection,
  type LessonRule,
} from "../shared/schema/lessons.ts";
import { type OwnCorrection } from "../shared/schema/choices.ts";
import { type ChoiceEngine } from "./choices.ts";
import { ok, refuse, type Answer } from "./route.ts";
import { type Stores } from "./storage/index.ts";

// How many of them one agent reads at most, the latest first. One with "Never again" always
// comes.
const mostGiven = 100;

const idsIn = (rules: LessonRule[]) =>
  rules.flatMap((r) =>
    r.type === "add" ? (r.corrections ?? []).map((c) => c.id) : [],
  );

export function createCorrections(
  choices: ChoiceEngine,
  { corrections, lessons, workflows }: Stores,
) {
  // Those of the accepted rules that an agent wrote.
  function acceptedIn(projectId: string) {
    const written = lessons.of(projectId).filter(({ state }) => {
      if (state.kind === "applied") return true;
      if (state.kind !== "closed" || !state.launch) return false;
      // Closed before a pull request had them, so nothing prevents the mistake.
      const run = workflows.run(state.launch);
      return !run || !!run.pull;
    });
    return new Set(
      idsIn(
        written.flatMap((l) => l.rules.filter((r) => r.answer === "accepted")),
      ),
    );
  }

  const refusedIn = (projectId: string) =>
    new Set(
      lessons
        .refusedOf(projectId)
        .flatMap((r) => (r.corrections ?? []).map((c) => c.id)),
    );

  function all(projectId: string, works?: string[]) {
    const marks = corrections.of(projectId);
    const accepted = acceptedIn(projectId);
    return choices.corrections(projectId, works).map((c) => ({
      ...c,
      never: !!marks.get(c.id)?.never,
      used: accepted.has(c.id),
    }));
  }

  // Those that an agent can read. One that is aside for a test of the principles is not here.
  function readable(projectId: string, most = Infinity) {
    const refused = refusedIn(projectId);
    const open = all(projectId).filter((c) => !c.kept && !c.used);
    const latest = open
      .filter((c) => !c.never && !refused.has(c.id))
      .slice(-most);
    return open.filter((c) => c.never || latest.includes(c));
  }

  return {
    // The texts for the agent that learns.
    forPrompt(projectId: string) {
      const given = readable(projectId, mostGiven);
      corrections.markRead(
        projectId,
        given.map((c) => c.id),
      );
      return given.map(({ asked, at, id, kind, never, said }) => ({
        ...{ id, at, kind, asked, said },
        never: never || undefined,
      }));
    },
    // Those that an answer can name, with the words that it must not copy.
    known: (projectId: string) =>
      new Map(
        readable(projectId).map(({ at, id, never, said }) => [
          id,
          {
            said,
            cited: {
              ...{ id, at },
              ...(never && { never: true as const }),
            } satisfies LessonCorrection,
          },
        ]),
      ),
    // Whether they are enough to learn without a pull request. `since` is the start of the
    // last lesson that had an answer.
    areEnough(projectId: string, since?: string) {
      const refused = refusedIn(projectId);
      const unused = readable(projectId).filter((c) => !refused.has(c.id));
      return (
        unused.some((c) => c.never) ||
        (unused.length > 1 &&
          unused.some((c) => !since || Date.parse(c.at) > Date.parse(since)))
      );
    },
    // For the page, the latest first. With `works`, only those of these launches.
    shown: (projectId: string, works?: string[]): OwnCorrection[] =>
      all(projectId, works)
        .map(({ at, id, kind, never, runId, said, used }) => ({
          ...{ id, at, kind, said, runId, never, used },
        }))
        .reverse(),
    setNever(projectId: string, id: string, on: boolean): Answer {
      const found = all(projectId).find((c) => c.id === id);
      if (!found)
        return refuse(
          404,
          "This correction is not there any more. Refresh the page.",
        );
      if (found.used) return refuse(409, "A rule has this correction already.");
      // A test cannot ask what an agent will read.
      if (on && found.kept) choices.release(id);
      corrections.setNever(projectId, id, on);
      return ok();
    },
  };
}

export type CorrectionEngine = ReturnType<typeof createCorrections>;
