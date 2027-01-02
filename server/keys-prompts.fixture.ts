import { approveMethod, fillApproval } from "../shared/approval.ts";
import { fillLook, lookMethod } from "../shared/blocked.ts";
import { comparisonPrompt } from "../shared/bug-tests.ts";
import { fillName, nameRule } from "../shared/branches.ts";
import { chatPrompt, fillLead } from "../shared/chat.ts";
import * as compass from "../shared/compass.ts";
import {
  endMethod,
  fillEnd,
  fillJudge,
  judgeMethod,
} from "../shared/completions.ts";
import { checkMethod, fillCheck } from "../shared/final.ts";
import { finderMethod } from "../shared/garden.ts";
import { chooserPrompt } from "../shared/own-prompts.ts";
import { lessonMethod } from "../shared/lessons.ts";
import { fillLocal, fixRules, reviewRules } from "../shared/local.ts";
import { reportRules } from "../shared/reports.ts";
import { choicePrompt } from "../shared/reviewer-choice.ts";
import { splitUses } from "../shared/schema/splits.ts";
import { fillSplit, splitMethodOf } from "../shared/splitting.ts";
import { talkMessage } from "../shared/talks.ts";
import { type KeyKind } from "./access.ts";

const blanks = (text: string) => (key: string) =>
  fillLocal(text, { key, fixKey: key, pull: "7" });

// The real text of each prompt, filled as the server does. A new kind of key fails the
// types until its prompt is here.
export const prompts: Record<KeyKind, ((key: string) => string)[]> = {
  lead: [
    (key) =>
      fillLead(
        chatPrompt(
          {
            name: "App",
            repository: "example/app",
            sourceId: "/app",
            tasks: { tracker: "github" },
          },
          { bot: { id: "", instructions: "" }, instructions: "" },
          false,
          "project-lead",
        ),
        key,
      ),
  ],
  talk: [(key) => talkMessage("id", "check", "Is it done?", key)],
  name: [(key) => fillName(nameRule("example/app"), key)],
  end: [
    (key) =>
      fillEnd(endMethod({ profile: "auto", taskId: "example/app#1" }), key),
  ],
  judge: [(key) => fillJudge(judgeMethod(), key)],
  check: [(key) => fillCheck(checkMethod({}, "example/app"), key)],
  choice: [
    (key) =>
      choicePrompt({
        ...{ key, bots: [], reviewers: [], files: [] },
        commit: "a".repeat(40),
      }),
  ],
  block: [(key) => fillLook(lookMethod(), key)],
  design: [(key) => fillApproval(approveMethod(), key)],
  review: [
    (key) =>
      blanks(reviewRules({ profile: "reviewer", prNumber: 7 }, "example/app"))(
        key,
      ),
    (key) => blanks(reportRules("alone", "auto"))(key),
  ],
  compare: [(key) => blanks(comparisonPrompt("a".repeat(40)))(key)],
  fix: [(key) => blanks(fixRules({}, "topic", "example/app"))(key)],
  lesson: [
    (key) =>
      lessonMethod({
        key,
        principles: "PRINCIPLES.md",
        repository: "example/app",
      }),
  ],
  garden: [(key) => finderMethod({ key, principles: "PRINCIPLES.md" })],
  compass: [
    (key) => compass.finderMethod(key),
    (key) => compass.writerMethod(key),
    (key) => compass.testerMethod(key),
  ],
  starter: [
    (key) =>
      chooserPrompt({
        ...{ key, bots: [], events: [] },
        now: "2026-01-01T10:00:00Z",
      }),
  ],
  split: splitUses.map(
    (use) => (key: string) => fillSplit(splitMethodOf(use) || "", key),
  ),
};
