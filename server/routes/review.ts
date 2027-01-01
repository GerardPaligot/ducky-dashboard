import { z, type ZodError } from "zod";
import { fixesPath, reviewPath } from "../../shared/local.ts";
import { sentFixes, sentReview } from "../../shared/schema/local.ts";
import { sentReport } from "../../shared/schema/reports.ts";
import { type Access } from "../access.ts";
import { describeTestReview, receiveTestReview } from "../bug-tests-answers.ts";
import {
  describeReport,
  howToReport,
  receiveReport,
  workOf,
} from "../reports.ts";
import {
  describeFixes,
  describeReview,
  howToFix,
  howToReview,
  receiveFixes,
  receiveReview,
} from "../reviews.ts";
import { type Answer, type Routes } from "../route.ts";
import { meetsOwnLists } from "../../shared/tasks.ts";

const reviews: Access = { only: "review" };

const fixes: Access = { only: "fix" };

const onlyReport = z.strictObject({ report: sentReport });

export const unreadable = ({ issues }: ZodError, how: object): Answer => ({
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

// All that the agents of a review in Ducky or of a test can do there, and those that only send
// a report. A
// new right is a new line here, and needs a decision of the owner.
export const review: Routes = (ducky) => [
  {
    method: "GET",
    path: reviewPath,
    access: reviews,
    answer: ({ review }) =>
      review!.only === "test"
        ? describeTestReview(ducky, review!)
        : review!.only
          ? describeReport(ducky, review!)
          : describeReview(ducky, review!),
  },
  {
    method: "POST",
    path: reviewPath,
    access: reviews,
    answer({ review, value }) {
      if (review!.only === "report") {
        const { data, error } = onlyReport.safeParse(value);
        if (data) return receiveReport(ducky, review!, data.report);
        const work = workOf(ducky, review!.requestId)!;
        return unreadable(error, howToReport(ducky, work));
      }
      const { data, error } = sentReview.safeParse(value);
      const launch = ducky.projects.assignment(review!.requestId);
      const project = ducky.projects
        .list()
        .find((p) => p.id === launch?.projectId);
      return data
        ? review!.only
          ? receiveTestReview(ducky, review!, data)
          : receiveReview(ducky, review!, data)
        : unreadable(
            error,
            howToReview(launch?.parts, meetsOwnLists(project, launch?.taskId)),
          );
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
