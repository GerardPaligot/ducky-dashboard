import { useMutation } from "@tanstack/react-query";
import {
  botsOf,
  deletedBot,
  namesake,
  nameTaken,
  withBots,
} from "../../shared/bots.ts";
import {
  assistant,
  chatJob,
  chiefOfStaff,
  leadJob,
} from "../../shared/chat.ts";
import {
  pictures,
  type Bot,
  type BotRequest,
} from "../../shared/schema/bots.ts";
import { profileOf, type ProfileId } from "../../shared/schema/profiles.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { client, holding } from "./client.ts";
import { send } from "./connection.ts";
import { useDucky } from "./ducky.ts";

// Saves or deletes bots, then calls `done`.
export function useBotChange(done: (request: BotRequest) => void) {
  const { refresh } = useDucky();
  return useMutation({
    mutationKey: holding("bots"),
    async mutationFn(request: BotRequest) {
      await send("/api/bots", request, "The bot was not saved.");
      // A refresh can take seconds, and the form chooses the new bot at once.
      client.setQueryData<Snapshot>(
        ["snapshot"],
        (old) =>
          old && {
            ...old,
            bots:
              request.type === "save"
                ? withBots(old.bots ?? [], request.bots)
                : old.bots?.map((b) =>
                    b.id === request.id ? deletedBot(b) : b,
                  ),
          },
      );
    },
    onSuccess(_, request) {
      done(request);
    },
    onSettled: () => void refresh(),
  });
}

// The first teammate of a project for each conversation job.
const firsts: Partial<Record<ProfileId, typeof assistant>> = {
  [chatJob]: assistant,
  [leadJob]: chiefOfStaff,
};

// A name and a picture that no other bot of the project has.
export function firstLook(bots: Bot[], sourceId: string, job: ProfileId) {
  const { bot, picture } = profileOf(job);
  const others = botsOf(bots, sourceId);
  const first = others.some((b) => b.job === job) ? undefined : firsts[job];
  const usual = first ?? { name: bot, instructions: "" };
  let { name } = usual;
  for (let n = 2; namesake(bots, { id: "", sourceId, name }); n++)
    name = `${usual.name} ${n}`;
  const free = [picture, ...pictures].find(
    (p) => !others.some((b) => b.picture === p),
  );
  return { ...usual, name, picture: free ?? picture };
}

export function nameProblem(
  bots: Bot[],
  bot: Pick<Bot, "id" | "name" | "sourceId">,
) {
  if (!bot.name.trim()) return "Enter a name.";
  return namesake(bots, bot) && nameTaken(bot.name.trim());
}
