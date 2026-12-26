import {
  type Account,
  type AccountChoices,
  type AccountDefault,
} from "../../../shared/schema/accounts.ts";
import {
  type OrchestratorId,
  type Provider,
} from "../../../shared/schema/tools.ts";
import { android } from "../data/projects.ts";
import { type Call, type Route } from "../route.ts";
import { changed } from "../state.ts";

const known: Record<OrchestratorId, Record<Provider, Account[]>> = {
  paseo: {
    codex: [{ id: "codex", name: "Codex", usable: true }],
    claude: [
      { id: "claude", name: "Claude", usable: true },
      { id: "claude-personal", name: "Claude (Personal)", usable: true },
      { id: "claude-side", name: "Claude (Side projects)", usable: false },
    ],
  },
  orca: {
    codex: [{ id: "system", name: "System default", usable: true }],
    claude: [
      {
        id: "system",
        name: "System default (work@example.com)",
        usable: true,
      },
      { id: "demo-personal", name: "personal@example.com", usable: true },
    ],
  },
};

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
