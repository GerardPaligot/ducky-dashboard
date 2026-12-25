import { type AgentAnswer } from "../../../shared/schema/answers.ts";
import { answers as texts } from "../data/answers.ts";
import { Refusal, type Route } from "../route.ts";
import { read } from "../state.ts";

export const answers: Route[] = [
  {
    method: "GET",
    path: "/api/answer",
    answer({ query }): AgentAnswer {
      const agent = read().agents.find((a) => a.id === query.get("id"));
      if (!agent) throw new Refusal(404, "This agent is no longer available.");
      return {
        text: texts[agent.id],
        whole: true,
        working: ["running", "waiting"].includes(agent.status),
      };
    },
  },
];
