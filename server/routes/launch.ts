import { accountId } from "../../shared/schema/accounts.ts";
import { orchestratorId, provider } from "../../shared/schema/tools.ts";
import { launch as start } from "../launch.ts";
import { ok, refuse, type Routes } from "../route.ts";

export const launch: Routes = ({
  bots,
  designs,
  directory,
  projectSnapshot,
  projects,
  services,
  workflows,
}) => [
  {
    method: "GET",
    path: "/api/models",
    async answer({ query }) {
      const choice = provider.safeParse(query.get("provider"));
      if (!choice.success) return refuse(400, "Choose Claude Code or Codex.");
      const wanted = orchestratorId.safeParse(query.get("orchestrator"));
      const orchestrator = services.orchestrators.find(
        (o) => o.id === wanted.data,
      );
      if (!orchestrator)
        return refuse(400, "Choose a configured orchestrator.");
      const { data: account } = accountId
        .optional()
        .safeParse(query.get("account") ?? undefined);
      return ok(await orchestrator.models(choice.data, account));
    },
  },
  {
    method: "POST",
    path: "/api/launch",
    async answer({ value }) {
      const askedAt = new Date().toISOString();
      return start(
        services,
        projects,
        bots,
        workflows,
        designs,
        await directory(),
        directory,
        projectSnapshot,
        value,
        { askedAt },
      );
    },
  },
];
