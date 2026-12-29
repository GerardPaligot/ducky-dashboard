import { type z } from "zod";
import { endPath, judgePath } from "../../shared/completions.ts";
import {
  completionRequest,
  ending,
  judgement,
} from "../../shared/schema/completions.ts";
import { type Access } from "../access.ts";
import {
  describeJudge,
  howFor,
  howToJudge,
  receiveEnd,
  receiveJudge,
} from "../completions.ts";
import { readCompletion } from "../completions-shown.ts";
import { refuse, type Answer, type Routes } from "../route.ts";

const ends: Access = { only: "end" };

const judges: Access = { only: "judge" };

const unreadable = (error: z.ZodError, how: object): Answer => ({
  status: 400,
  body: {
    error: "Ducky cannot read this answer. Correct it and send it again.",
    problems: error.issues.map(({ message, path }) => ({
      at: path.join("."),
      problem: message,
    })),
    how,
  },
});

// The agent of a task and the one that checks it can only do this. A new right is a new line
// here, and needs a decision of the owner.
export const completions: Routes = (ducky) => [
  {
    method: "POST",
    path: endPath,
    access: ends,
    answer({ end, value }) {
      const { data, error } = ending.safeParse(value);
      return data
        ? receiveEnd(ducky, end!, data)
        : unreadable(error!, howFor(ducky, end!));
    },
  },
  {
    method: "GET",
    path: judgePath,
    access: judges,
    answer: ({ judge }) => describeJudge(ducky, judge!),
  },
  {
    method: "POST",
    path: judgePath,
    access: judges,
    answer({ judge, value }) {
      const { data, error } = judgement.safeParse(value);
      return data
        ? receiveJudge(ducky, judge!, data)
        : unreadable(error!, howToJudge);
    },
  },
  {
    // An ended one has only the start of its texts in the lists.
    method: "GET",
    path: "/api/completions",
    answer: ({ query }) => readCompletion(ducky, query.get("id") ?? ""),
  },
  {
    // What the owner decides about a result.
    method: "POST",
    path: "/api/completions",
    answer({ value }) {
      const { data } = completionRequest.safeParse(value);
      if (!data) return refuse(400, "Check the answer to this result.");
      return ducky.workflowEngine.completions.handle(data);
    },
  },
];
