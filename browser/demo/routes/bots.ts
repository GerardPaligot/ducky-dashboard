import {
  deletedBot,
  keptBots,
  namesake,
  nameTaken,
  withBots,
} from "../../../shared/bots.ts";
import { type BotRequest } from "../../../shared/schema/bots.ts";
import { Refusal, type Call, type Route } from "../route.ts";
import { change, read } from "../state.ts";
import { rename } from "./chats.ts";

export const bots: Route[] = [
  {
    method: "POST",
    path: "/api/bots",
    answer({ value }: Call<BotRequest>) {
      const { bots = [] } = read();
      if (value.type === "save") {
        const next = withBots(bots, value.bots);
        const taken = value.bots.find((b) => namesake(next, b));
        if (taken) throw new Refusal(409, nameTaken(taken.name));
        change((old) => rename({ ...old, bots: next }, bots));
      } else if (value.type === "keep")
        change((old) => ({ ...old, bots: keptBots(bots, value) }));
      else
        change((old) => ({
          ...old,
          bots: bots.map((b) => (b.id === value.id ? deletedBot(b) : b)),
          workflows: old.workflows && {
            ...old.workflows,
            rules: old.workflows.rules?.filter((r) => r.botId !== value.id),
          },
        }));
    },
  },
];
