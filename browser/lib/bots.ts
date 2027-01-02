import { useMutation } from "@tanstack/react-query";
import { withRenames } from "../../shared/bot-names.ts";
import {
  deletedBot,
  keptBots,
  namesake,
  nameTaken,
  withBots,
} from "../../shared/bots.ts";
import { type Bot, type BotRequest } from "../../shared/schema/bots.ts";
import { kindOf } from "../../shared/schema/kinds.ts";
import { holding } from "./client.ts";
import { send } from "./connection.ts";
import { useDucky } from "./ducky.ts";
import { withMore } from "./effects.ts";
import { useEdit } from "./team.ts";
import { replaceSnapshot } from "./replace.ts";

function botsAfter(
  bots: Bot[],
  request: Exclude<BotRequest, { type: "keepNames" }>,
) {
  switch (request.type) {
    case "save":
      return withBots(bots, request.bots);
    case "delete":
      return bots.map((b) => (b.id === request.id ? deletedBot(b) : b));
    case "rename":
      return withRenames(bots, request.names);
    case "keep":
      return keptBots(bots, request);
  }
}

// Changes bots, then calls `done`.
export function useBotChange(done: (request: BotRequest) => void) {
  const { refresh } = useDucky();
  const edit = useEdit();
  const { error, isPending, mutate } = useMutation({
    mutationKey: holding("bots"),
    async mutationFn(request: BotRequest) {
      await send("change-bots", request, "The bot was not saved.");
      // A refresh can take seconds, and the form chooses the new bot at once.
      replaceSnapshot((old) =>
        request.type === "keepNames"
          ? {
              ...old,
              keptNames: [...(old.keptNames ?? []), request.sourceId],
            }
          : { ...old, bots: botsAfter(old.bots ?? [], request) },
      );
    },
    onSuccess(_, request) {
      done(request);
    },
    onSettled: () => void refresh(),
  });
  return {
    error,
    isPending: isPending || edit.busy,
    // `more` is what the project adds to the instructions of this bot.
    mutate(request: BotRequest, more?: string) {
      if (request.type === "keep" || request.type === "keepNames")
        mutate(request);
      else
        edit.send({
          ...{ edit: { on: "bots", request }, more },
          plain: () => mutate(withMore(request, more)),
          done: () => done(request),
        });
    },
  };
}

// Its kind, unless its name already says it.
export const detailsOf = ({ name, kind }: Pick<Bot, "name" | "kind">) =>
  name === kindOf(kind).name ? [] : [kindOf(kind).name];

export function nameProblem(
  bots: Bot[],
  bot: Pick<Bot, "id" | "name" | "sourceId">,
) {
  if (!bot.name.trim()) return "Enter a name.";
  return namesake(bots, bot) && nameTaken(bot);
}
