import { talkRequest, talkStart } from "../../shared/schema/talks.ts";
import { talkPath } from "../../shared/talks.ts";
import { type Access } from "../access.ts";
import { act, describeAnswer, describeTalk, howToAct } from "../deeds.ts";
import { refuse, type Routes } from "../route.ts";

const access: Access = { only: "talk" };

// The first route is for the owner. The others are all that the conversation of a task can do
// in Ducky. A new right is a new line there, and needs a decision of the owner.
export const talks: Routes = (ducky) => [
  {
    method: "POST",
    path: "/api/talks",
    answer(call) {
      const { data } = talkStart.safeParse(call.value);
      if (!data) return refuse(400, "Refresh the page, then try again.");
      call.failure =
        "Ducky could not start this conversation. Refresh the page, then try again.";
      return ducky.workflowEngine.startTalk(data);
    },
  },
  {
    method: "GET",
    path: talkPath,
    access,
    answer: ({ talk }) => describeTalk(ducky, talk!),
  },
  {
    method: "GET",
    path: talkPath + "/answers/:agent",
    access,
    answer: ({ params, talk }) =>
      describeAnswer(ducky, talk!, decodeURIComponent(params.agent)),
  },
  {
    method: "POST",
    path: talkPath,
    access,
    answer({ talk, value }) {
      const { data, error } = talkRequest.safeParse(value);
      if (data) return act(ducky, talk!, data);
      return {
        status: 400,
        body: {
          error: "Ducky cannot read this action. Correct it and send it again.",
          problems: error.issues.map(({ message, path }) => ({
            at: path.join("."),
            problem: message,
          })),
          how: howToAct,
        },
      };
    },
  },
];
