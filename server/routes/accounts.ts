import { accountDefault } from "../../shared/schema/accounts.ts";
import { provider } from "../../shared/schema/tools.ts";
import { readAccounts } from "../launch-accounts.ts";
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
        // `project` is a checkout. `run` is the task of a run, or empty, and `of` the
        // project that it was started from.
        let sourceId: string | undefined = params.project;
        if (params.run !== undefined) {
          const place = await placeRun(
            ducky,
            await ducky.directory(),
            orchestrator.id,
            params.run || undefined,
            params.of || undefined,
          );
          if ("status" in place) return place;
          sourceId = place.current.project.id;
        }
        const accounts = await readAccounts(orchestrator, choice.data);
        if (!Array.isArray(accounts)) return accounts;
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
          const accounts = await readAccounts(orchestrator, provider);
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
