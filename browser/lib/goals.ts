import { type GoalRequest } from "../../shared/schema/goals.ts";
import { useClick, useOff } from "./clicking.ts";

// Tells a bot that its goal is not what the owner meant. A goal has no buttons of its task,
// so only its own place shows it.
export function useCorrection(id: string, title: string) {
  const act = useClick();
  const on = ["Goal:" + id];
  const off = useOff(on);
  return {
    ...{ on, off },
    correct: (request: GoalRequest, done: () => void) =>
      act({
        ...{ kind: "goal", request, title, on },
        said() {
          done();
          return "Your words go to the bot soon";
        },
      }),
  };
}
