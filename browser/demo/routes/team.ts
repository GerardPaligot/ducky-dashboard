import { isRename } from "../../../shared/bot-names.ts";
import { outcomeOf } from "../../../shared/follow.ts";
import {
  type TeamAnswer,
  type TeamRequest,
} from "../../../shared/schema/team.ts";
import { serverFacts } from "../facts.ts";
import { Refusal, type Call, type Route } from "../route.ts";
import { change, read } from "../state.ts";
import { rename } from "./chats.ts";
import { checkLessons, settle } from "./team-lessons.ts";

export const team: Route[] = [
  {
    method: "POST",
    path: "/api/team",
    answer({ value }: Call<TeamRequest>): TeamAnswer {
      const outcome = outcomeOf(value, read(), serverFacts(read()));
      if ("problem" in outcome)
        throw new Refusal(outcome.status, outcome.problem);
      const { after, asks, projects, seen } = outcome;
      checkLessons(read(), after);
      const shown = "seen" in value ? value.seen : undefined;
      if (asks && shown !== seen)
        return {
          confirm: { seen, changed: shown ? true : undefined, projects },
        };
      const titled = value.type !== "all" || !isRename(value.edit);
      change((old) =>
        titled
          ? rename({ ...old, ...after }, old.bots ?? [])
          : { ...old, ...after },
      );
      settle();
      const { bots, follows, harnesses, limits, teams, workflows } = read();
      return {
        saved: {
          ...{ bots: bots!, follows: follows!, limits: limits! },
          ...{ harnesses, teams: teams! },
          workflows: workflows!,
        },
      };
    },
  },
];
