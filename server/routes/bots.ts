import { formatExcess, nameTaken } from "../../shared/bots.ts";
import { botRequest } from "../../shared/schema/bots.ts";
import { renameChats } from "../chats.ts";
import { notInDucky } from "../messages.ts";
import { ok, refuse, type Routes } from "../route.ts";

export const bots: Routes = (ducky) => [
  {
    method: "POST",
    path: "/api/bots",
    // The form checked the account and the model, and each launch checks again.
    async answer({ value }) {
      const { bots, projects, workflows } = ducky;
      const parsed = botRequest.safeParse(value);
      if (!parsed.success)
        return refuse(
          400,
          "Check the choices of this bot, then save again. If this page was open since before an update of Ducky, refresh it first.",
        );
      const request = parsed.data;
      if (request.type === "delete") {
        bots.remove(request.id);
        workflows.removeBot(request.id);
        return ok();
      }
      if (request.type === "keep") {
        bots.keep(request.ids);
        return ok();
      }
      const enabled = projects.enabled();
      if (request.bots.some((b) => !enabled.has(b.sourceId)))
        return refuse(403, notInDucky);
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
      const refused = bots.save(request.bots);
      if (!refused) {
        await renameChats(ducky, earlier, request.bots);
        return ok();
      }
      return refuse(
        409,
        refused.reason === "name"
          ? nameTaken(refused.bot.name)
          : "This bot was deleted. Create a new one.",
      );
    },
  },
];
