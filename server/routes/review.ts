import { type ZodError } from "zod";
import { fixesPath, reviewPath } from "../../shared/local.ts";
import { sentFixes, sentReview } from "../../shared/schema/local.ts";
import { type Access } from "../access.ts";
import {
  describeFixes,
  describeReview,
  howToFix,
  howToReview,
  receiveFixes,
  receiveReview,
} from "../reviews.ts";
import { type Answer, type Routes } from "../route.ts";

const reviews: Access = { only: "review" };

const fixes: Access = { only: "fix" };

const unreadable = ({ issues }: ZodError, how: object): Answer => ({
  status: 400,
  body: {
    error: "Ducky cannot read this answer. Correct it and send it again.",
    problems: issues.map(({ message, path }) => ({
      at: path.join("."),
      problem: message,
    })),
    how,
  },
});

// All that the agents of a review in Ducky can do there. A new right is a new line here,
// and needs a decision of the owner.
export const review: Routes = (ducky) => [
  {
    method: "GET",
    path: reviewPath,
    access: reviews,
    answer: ({ review }) => describeReview(ducky, review!),
  },
  {
    method: "POST",
    path: reviewPath,
    access: reviews,
    answer({ review, value }) {
      const { data, error } = sentReview.safeParse(value);
      return data
        ? receiveReview(ducky, review!, data)
        : unreadable(error, howToReview);
    },
  },
  {
    method: "GET",
    path: fixesPath,
    access: fixes,
    answer: ({ fix }) => describeFixes(ducky, fix!),
  },
  {
    method: "POST",
    path: fixesPath,
    access: fixes,
    answer({ fix, value }) {
      const { data, error } = sentFixes.safeParse(value);
      return data
        ? receiveFixes(ducky, fix!, data)
        : unreadable(error, howToFix);
    },
  },
];
