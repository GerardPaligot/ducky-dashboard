import {
  foundAnswer,
  splitAnswer,
  wholeAnswer,
} from "../../shared/schema/splits.ts";
import { shapeProblems, splitPath } from "../../shared/splitting.ts";
import { z } from "zod";
import { type Access } from "../access.ts";
import { over, type Routes } from "../route.ts";
import { describeSplit, howToAnswer } from "../splits-answers.ts";
import { lookNow } from "./splits.ts";

const sent = z.discriminatedUnion("answer", [
  foundAnswer,
  splitAnswer,
  wholeAnswer,
]);

const only: Access = { only: "split" };

// The two agents that prepare the split of a task can only do this. A new right is a new line
// here, and needs a decision of the owner.
export const split: Routes = (ducky) => [
  {
    method: "GET",
    path: splitPath,
    access: only,
    answer: ({ split }) => describeSplit(ducky, split!),
  },
  {
    method: "POST",
    path: splitPath,
    access: only,
    async answer({ split, value }) {
      const { data, error } = sent.safeParse(value);
      const known = ducky.splits.get(split!.splitId);
      if (!known) return over();
      if (!data)
        return {
          status: 400,
          body: {
            error:
              "Ducky cannot read this answer. Correct it and send it again.",
            problems: shapeProblems(error!),
            how: howToAnswer(known),
          },
        };
      const answer = await ducky.splitEngine.answer(split!, data);
      if (answer.status === 200) lookNow(ducky, known.projectId);
      return answer;
    },
  },
];
