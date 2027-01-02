import { z } from "zod";
import { ownPath } from "../../shared/own-bots.ts";
import { howToAnswer } from "../../shared/own-prompts.ts";
import {
  ownAnswer,
  ownBotsRequest,
  type OwnHistory,
} from "../../shared/schema/own-bots.ts";
import { expected } from "../compass-test.ts";
import { type Context } from "../context.ts";
import { skillsOf } from "../own-skills.ts";
import { ok, refuse, type Answer, type Routes } from "../route.ts";
import { lookNow } from "./splits.ts";

// How many starts and refusals the page of a bot shows.
const most = 20;

// What can start does so now, and not at the next check. The answer does not wait for it.
function startNow(ducky: Context, projectId?: string) {
  void ducky.ownStarts
    .tick(ducky.directory)
    // The check of each minute does the same.
    .catch(() => {})
    .then(() => lookNow(ducky, projectId));
}

function historyOf({ ownBots }: Context, botId: string): OwnHistory {
  const starts = ownBots.starts
    .by(botId, most)
    .map(({ request: _, ...start }) => start);
  const refusals = ownBots.questions
    .refusing(botId, most)
    .flatMap(({ answer, state }) =>
      state.kind === "answered"
        ? (answer?.no ?? []).flatMap(({ bot, why }) =>
            bot === botId ? { at: state.at, why } : [],
          )
        : [],
    );
  return { starts, refusals: refusals.slice(0, most) };
}

const idIn = (query: URLSearchParams, name: string) =>
  z.uuid().safeParse(query.get(name)).data;

export const ownBots: Routes = (ducky) => [
  {
    method: "GET",
    path: "/api/own-bots",
    owned: true,
    answer({ query }) {
      const id = idIn(query, "bot");
      return id ? ok(historyOf(ducky, id)) : refuse(400, "Choose a bot.");
    },
  },
  {
    method: "GET",
    path: "/api/own-bots/skills",
    owned: true,
    async answer({ query }) {
      const id = idIn(query, "project");
      const project = ducky.projects.list().find((p) => p.id === id);
      return project
        ? ok(await skillsOf(ducky.services, ducky, project))
        : refuse(404, "This project is not in Ducky any more.");
    },
  },
  {
    method: "GET",
    path: "/api/own-bots/try",
    owned: true,
    answer({ query }) {
      const id = idIn(query, "id");
      const trial = id && ducky.ownQuestions.trialOf(id);
      return trial ? ok(trial) : refuse(404, "This try is not there any more.");
    },
  },
  {
    method: "POST",
    path: "/api/own-bots",
    touches: "ducky",
    async answer({ value }): Promise<Answer> {
      const { data } = ownBotsRequest.safeParse(value);
      if (!data) return refuse(400, "Check the bot, then try again.");
      const { ownQuestions, ownStarts } = ducky;
      switch (data.type) {
        case "pause":
          return ownStarts.pause(data.bot, data.paused);
        case "try": {
          const { type: _, ...sentence } = data;
          return ownQuestions.tryIt(sentence);
        }
        case "start": {
          const answer = await ownStarts.click(data);
          if (answer.status === 200) startNow(ducky);
          return answer;
        }
        case "allow":
        case "refuse": {
          const allow = data.type === "allow";
          const answer = await ownStarts.answerAsk(data.id, allow);
          if (allow && answer.status === 200) startNow(ducky);
          return answer;
        }
      }
    },
  },
  // All that the agent of a question can do in Ducky. A new right is a new line here, and
  // needs a decision of the owner.
  {
    method: "POST",
    path: ownPath,
    access: { only: "starter" },
    answer: ({ starter, value }) =>
      expected(ownAnswer, howToAnswer, async (data) => {
        const answer = await ducky.ownQuestions.receive(starter!, data);
        if (answer.status === 200) startNow(ducky);
        return answer;
      })(value),
  },
];
