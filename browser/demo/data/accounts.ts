import { type Account } from "../../../shared/schema/accounts.ts";
import {
  type OrchestratorId,
  type Provider,
} from "../../../shared/schema/tools.ts";

export const known: Record<OrchestratorId, Record<Provider, Account[]>> = {
  paseo: {
    sample: [{ id: "sample", name: "Sample", usable: true }],
    codex: [{ id: "codex", name: "Codex", usable: true }],
    claude: [
      { id: "claude", name: "Claude", usable: true },
      { id: "claude-personal", name: "Claude (Personal)", usable: true },
      { id: "claude-side", name: "Claude (Side projects)", usable: false },
    ],
  },
  orca: {
    // Orca does not list the accounts of this one.
    sample: [
      {
        ...{ id: "active", name: "Active account" },
        ...{ usable: true, unlisted: true },
      },
    ],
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
