import { accountDefault } from "../../shared/schema/accounts.ts";
import { computerId, computerOf } from "../../shared/places.ts";
import { provider } from "../../shared/schema/tools.ts";
import { readAccounts, usualThere } from "../launch-accounts.ts";
import { notInDucky } from "../messages.ts";
import { ok, refuse, type Routes } from "../route.ts";
import { placeRun } from "../runs.ts";

export const accounts: Routes = (ducky) => {
  const { projects, services } = ducky;
  return [
    {
      method: "GET",
      path: "/api/accounts",
      async answer({ query }) {
        const params = Object.fromEntries(query);
        const choice = provider.safeParse(params.provider);
        const orchestrator = services.orchestrators.find(
          (o) => o.id === params.orchestrator,
        );
        if (!choice.success || !orchestrator)
          return refuse(400, "Choose a tool and a provider.");
        // `project` is a checkout. `run` is a task that belongs to a project.
        let sourceId: string | undefined = params.project;
        let { data: computer } = computerId.safeParse(params.computer);
        if (params.run !== undefined) {
          const place = await placeRun(
            ducky,
            await ducky.directory(),
            params.run,
          );
          if ("status" in place) return place;
          sourceId = place.current.home;
          computer = computerOf(place.current.project.id);
        }
        const accounts = await readAccounts(
          services.tools,
          ...([orchestrator, choice.data, computer] as const),
        );
        if (!Array.isArray(accounts)) return accounts;
        // The default of a project is an account of this Mac.
        if (computer)
          return ok({
            accounts,
            preferred: usualThere(accounts, choice.data),
          });
        return ok({
          accounts,
          sourceId,
          preferred:
            sourceId &&
            projects.preferredAccount(sourceId, {
              orchestrator: orchestrator.id,
              provider: choice.data,
            }),
        });
      },
    },
    {
      method: "POST",
      path: "/api/accounts",
      async answer({ value }) {
        const parsed = accountDefault.safeParse(value);
        if (!parsed.success) return refuse(400, "Choose an account.");
        const { sourceId, orchestrator: id, provider, account } = parsed.data;
        if (!projects.enabled().has(sourceId)) return refuse(403, notInDucky);
        const orchestrator = services.orchestrators.find((o) => o.id === id);
        if (!orchestrator)
          return refuse(400, "Choose a configured orchestrator.");
        if (account) {
          const accounts = await readAccounts(
            services.tools,
            orchestrator,
            provider,
          );
          if (!Array.isArray(accounts)) return accounts;
          if (!accounts.some((a) => a.id === account && a.usable))
            return refuse(409, "This account was removed or signed out.");
        }
        projects.preferAccount(parsed.data);
        return ok();
      },
    },
  ];
};
