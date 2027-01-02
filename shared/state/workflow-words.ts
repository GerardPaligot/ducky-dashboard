// What a choice about the workflow of a project lets Ducky do, in the words of the owner.
import { closedNames } from "../../services/index.ts";
import { answerLimit } from "../blocked.ts";
import { guardLimit } from "../schema/checks.ts";
import { ownerHours } from "../schema/later.ts";
import { mostLines, mostPaths } from "../schema/rules.ts";
import { type Snapshot } from "../schema/snapshot.ts";
import { type WorkflowRequest } from "../schema/workflows.ts";
import { linkOf } from "../follow-sync.ts";
import { teamNameOf } from "../team.ts";
import { workflowNotices } from "./follow-notes.ts";

// What is different once Ducky took a change of a workflow.
export const workflowNotice = (request: WorkflowRequest, data: Snapshot) =>
  request.type === "merging"
    ? request.by === "lead"
      ? "Ducky merges from now on"
      : "You merge from now on"
    : request.type === "answering"
      ? {
          later: "You answer first from now on, then the Chief of Staff",
          lead: "The Chief of Staff answers from now on",
          team: `Same as ${teamNameOf(data, linkOf(data, request.sourceId)?.team ?? "")} from now on`,
          you: "You answer from now on",
        }[request.by]
      : request.type === "approving"
        ? {
            later: "You approve first from now on, then the Chief of Staff",
            lead: "The Chief of Staff approves the designs from now on",
            you: "You approve the designs from now on",
          }[request.by]
        : request.type === "anyway" && request.head
          ? "The workflow goes on with this pull request"
          : workflowNotices[request.type];

// Before Ducky merges without the owner. The first risk is the one to read.
export const mergingWords = {
  does: () =>
    `The Chief of Staff decides if the work is finished. Then Ducky merges the pull request, and you get one notification with its decisions. A ${closedNames()} that needs no pull request is completed in the same way, with its result as a comment.`,
  risks: [
    "Nobody else looks at the work before it is merged.",
    "Ducky starts an agent that failed again, once and without you.",
    "It does not fit a project where a merge also deploys.",
    "It does not fit a repository that belongs to a company.",
  ],
  after: "No merge starts after that.",
  asksToAnswer:
    "The Chief of Staff merges here. Let it also answer an agent that is blocked or that failed twice? Without it, that agent waits for you.",
};

// Before agents get answers without the owner. The first risk is the one to read.
export const answeringWords = {
  does: "When an agent stops before its step is done, the Chief of Staff reads what it wrote and its work, and answers it. You read the answers later.",
  later: `You have ${ownerHours} hours to answer first.`,
  risks: [
    "Nobody else reads an answer before the agent gets it.",
    "An answer gives no permission. The agent keeps those of its step.",
    `After ${answerLimit} answers at the same step, you decide.`,
    "Each look is a message in the conversation of the task, and uses a part of your subscription.",
  ],
  after: "No answer is sent after that.",
  // Why the choice of a team does not reach a project.
  missing: "No change without a Chief of Staff",
  off: "No change until the workflow is on",
  own: "No change, because you chose there",
};

// What a list of files refuses.
export const guardWords = {
  known: "It is already in the list.",
  full: `The list is full. It takes ${guardLimit} lines.`,
  root: "Start at the root of the repository, without a / before it.",
};

export const ruleWords = {
  designed: "Only for a task with a design.",
  byLead: "Only if the Chief of Staff says that it is needed.",
  full: `The list takes at most ${mostPaths} lines.`,
  root: "Start each line at the root of the repository, without a / before it.",
  lines: `Write a whole number of lines, from 1 to ${mostLines.toLocaleString("en")}.`,
};

// For the choice of a team, which its projects follow.
export const startsAllReviewers =
  "A project without a Chief of Staff starts all its reviewers.";
