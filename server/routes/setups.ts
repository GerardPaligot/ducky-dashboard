import { computerId } from "../../shared/places.ts";
import { accountId } from "../../shared/schema/accounts.ts";
import { launchRequest } from "../../shared/schema/launch.ts";
import { toolRef } from "../../shared/schema/tools.ts";
import { setupThere, sharedReads } from "../accounts-there.ts";
import { ok, refuse, type Routes } from "../route.ts";

const { model, reasoning } = launchRequest.shape;

const asked = toolRef.extend({
  computer: computerId,
  account: accountId.optional(),
  ...{ model, reasoning },
});

export const setups: Routes = ({ bots, services }) => [
  {
    method: "GET",
    path: "/api/setups",
    async answer({ query }) {
      const { data } = asked.safeParse(Object.fromEntries(query));
      if (
        !data ||
        !services.orchestrators.some((o) => o.id === data.orchestrator)
      )
        return refuse(400, "Choose a computer and a tool.");
      const { computer, ...settings } = data;
      return ok(
        await setupThere(services, settings, computer, {
          bot: bots.list().find((b) => b.id === query.get("bot"))?.name,
          reads: sharedReads(services),
        }),
      );
    },
  },
];
