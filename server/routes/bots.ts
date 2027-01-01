import { formatExcess } from "../../shared/bots.ts";
import { botRequest } from "../../shared/schema/bots.ts";
import { isTeamId } from "../../shared/schema/team.ts";
import { stable } from "../../shared/team.ts";
import { renameChats } from "../chats.ts";
import { notInDucky } from "../messages.ts";
import { ok, refuse, type Routes } from "../route.ts";
import { notPlain, problemThere, readsOnce, takesBots } from "../team.ts";

export const bots: Routes = (ducky) => [
  {
    method: "POST",
    path: "/api/bots",
    touches: "ducky",
    // The form checked the account and the model, and each launch checks again.
    async answer({ value }) {
      const { bots, lessonEngine, ownStarts, projects, workflows } = ducky;
      const parsed = botRequest.safeParse(value);
      if (!parsed.success)
        return refuse(
          400,
          "Check the choices of this bot, then save again. If this page was open since before an update of Ducky, refresh it first.",
        );
      const request = parsed.data;
      if (request.type === "keep") {
        bots.keep(request);
        return ok();
      }
      if (request.type === "keepNames") {
        if (!takesBots(ducky, request.sourceId)) return refuse(403, notInDucky);
        bots.keepNames(request.sourceId);
        return ok();
      }
      const answer = notPlain(ducky, { on: "bots", request });
      if (answer) return answer;
      if (request.type === "delete") {
        bots.remove(request.id);
        workflows.removeBot(request.id);
        ownStarts.endFor(request.id);
        lessonEngine.team.settle();
        return ok();
      }
      // An open conversation keeps its title. The page offers the new one there.
      if (request.type === "rename") {
        bots.rename(request.names);
        return ok();
      }
      for (const bot of request.bots) {
        // Without a linked project, this bot cannot write a design yet.
        const project = projects
          .list()
          .find((p) => p.sourceId === bot.sourceId);
        const excess = project ? formatExcess(bot, project.repository) : 0;
        if (excess)
          return refuse(
            400,
            `The format of the design is ${excess} characters too long for the prompt. Shorten it, then save again.`,
          );
      }
      const earlier = bots.list();
      const reads = readsOnce(ducky.services);
      for (const bot of request.bots) {
        const before = earlier.find((b) => b.id === bot.id);
        if (isTeamId(bot.sourceId)) continue;
        if (before && stable(before.settings) === stable(bot.settings))
          continue;
        const problem = await problemThere(ducky, bot.sourceId, bot, reads);
        if (!problem) continue;
        const { account, orchestrator, provider } = bot.settings;
        return {
          status: 409,
          body: {
            error: problem.why,
            ...(problem.account && {
              account: { orchestrator, provider, account },
            }),
          },
        };
      }
      bots.save(request.bots);
      lessonEngine.team.settle();
      await renameChats(ducky, earlier, request.bots);
      return ok();
    },
  },
];
