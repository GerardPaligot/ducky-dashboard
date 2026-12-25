import { type Thread } from "../../../shared/findings.ts";
import { notes, pullUrl } from "./basics.ts";
import { threads as recipes } from "./workflows.ts";

const thread = (id: number): Thread => ({
  id,
  resolved: false,
  comments: 1,
  answered: false,
  robot: true,
});

// The review threads that a robot started, by the URL of their pull request.
export const threads: Record<string, Thread[]> = {
  // Its author is working.
  [pullUrl(8431)]: [thread(501), thread(502)],
  [`https://github.com/${notes}/pull/17`]: [thread(601), thread(602)],
  ...recipes,
};
