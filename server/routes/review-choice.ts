import { choicePath } from "../../shared/reviewer-choice.ts";
import { choiceAnswer } from "../../shared/schema/reviewer-choice.ts";
import { howToChoose, receiveChoice } from "../reviewer-choices.ts";
import { type Routes } from "../route.ts";

// All that the Chief of Staff can do in Ducky while it chooses the reviewers of a task. The
// message has every fact, so there is nothing to read. A new right is a new line here, and
// needs a decision of the owner.
export const reviewChoice: Routes = (ducky) => [
  {
    method: "POST",
    path: choicePath,
    access: { only: "choice" },
    answer({ choice, value }) {
      const { data, error } = choiceAnswer.safeParse(value);
      if (data) return receiveChoice(ducky, choice!, data);
      return {
        status: 400,
        body: {
          error: "Ducky cannot read this answer. Correct it and send it again.",
          problems: error.issues.map(({ message, path }) => ({
            at: path.join("."),
            problem: message,
          })),
          how: howToChoose,
        },
      };
    },
  },
];
