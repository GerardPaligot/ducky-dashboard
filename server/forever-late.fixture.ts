// What the worlds of `forever-*.fixture.ts` need for the time that the owner has to answer.
import { type Later } from "../shared/schema/later.ts";
import { root } from "./forever-team.fixture.ts";
import { type Event } from "./forever-explore.fixture.ts";

// The choice of who decides, as the stores keep it.
export const chosen = (on?: true | "later") =>
  on ? [{ sourceId: root, by: on === true ? ("lead" as const) : on }] : [];

// Never the time itself, or no two situations would be the same.
export const stateOf = (later?: Later) =>
  later && (later.passed ? "passed" : "open");

// Only while something waits for the owner first. One engine sees all of it, because it counts
// in its memory when it last looked. After the gap, the owner has 15 minutes more.
export const nobodyAnswers = (
  waits: (Later | undefined)[],
  pass: (minutes: number) => void,
  start: () => () => Promise<unknown>,
): Event[] =>
  waits.some((later) => later && !later.passed)
    ? [
        {
          ...{ name: "nobody answers for 4 hours", by: "owner" },
          async run() {
            const check = start();
            await check();
            for (const minutes of [241, 8, 8]) {
              pass(minutes);
              await check();
            }
          },
        },
      ]
    : [];
