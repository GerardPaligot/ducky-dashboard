import {
  type AccountChoices,
  type AccountDefault,
} from "../../../shared/schema/accounts.ts";
import {
  type OrchestratorId,
  type Provider,
} from "../../../shared/schema/tools.ts";
import { goneTool } from "../../../shared/tool-names.ts";
import { accountsOn, findOn } from "../accounts-there.ts";
import { known } from "../data/accounts.ts";
import { android } from "../data/projects.ts";
import { tools } from "../data/tools.ts";
import { Refusal, type Call, type Route } from "../route.ts";
import { changed } from "../state.ts";

const place = (
  sourceId: string,
  orchestrator: OrchestratorId,
  provider: Provider,
) => [sourceId, orchestrator, provider].join(" ");

const defaults = new Map([
  [place(android, "paseo", "claude"), "claude"],
  [place(android, "orca", "claude"), "system"],
]);

export const accounts: Route[] = [
  {
    method: "GET",
    path: "/api/accounts",
    answer({ query }): AccountChoices {
      const orchestrator = query.get("orchestrator") as OrchestratorId;
      const provider = query.get("provider") as Provider;
      const computer = query.get("computer");
      if (computer) {
        const ref = { orchestrator, provider };
        const accounts = accountsOn(ref);
        const mine = query.get("account");
        const found = mine
          ? findOn(computer, { ...ref, account: mine }, query.get("bot"))
          : undefined;
        const { problem, state } = found?.answer ?? {};
        return {
          accounts,
          preferred: accounts.find((a) => a.usual)?.id,
          there:
            state && state !== "away"
              ? { state, problem, account: found?.account?.id }
              : undefined,
        };
      }
      const tool = tools[orchestrator].find((t) => t.id === provider);
      if (!tool || tool.problem)
        throw new Refusal(
          409,
          tool?.problem ?? goneTool({ orchestrator, provider }),
        );
      // A run always starts in the same project here.
      const sourceId =
        query.get("project") ?? (query.has("run") ? android : undefined);
      return {
        accounts: known[orchestrator][provider],
        sourceId,
        preferred:
          sourceId && defaults.get(place(sourceId, orchestrator, provider)),
      };
    },
  },
  {
    method: "POST",
    path: "/api/accounts",
    answer({ value }: Call<AccountDefault>) {
      const { sourceId, orchestrator, provider, account } = value;
      const key = place(sourceId, orchestrator, provider);
      if (account) defaults.set(key, account);
      else defaults.delete(key);
      changed();
    },
  },
];
