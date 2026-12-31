import { type Facts } from "../../shared/follow-sync.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import { toolName } from "../../shared/tool-names.ts";
import { factsOf } from "../../shared/state/follow.ts";
import { known } from "./data/accounts.ts";

// What the server knows about the projects, with the accounts.
export const serverFacts = (data: Snapshot): Facts => ({
  ...factsOf(data),
  unusable(sourceId, bot) {
    const { account, orchestrator, provider } = bot.settings;
    const reason = data.errors[orchestrator];
    if (reason) return { why: `${bot.name}: ${reason}`, unsure: true };
    const missing = factsOf(data).unusable(sourceId, bot);
    if (missing) return missing;
    const isUsable = known[orchestrator][provider].some(
      (a) => a.id === account && a.usable,
    );
    if (!isUsable)
      return {
        why: `The ${toolName({ orchestrator, provider })} account of ${bot.name} is signed out or not in ${orchestratorNames[orchestrator]} any more. Sign in there, or choose another account for ${bot.name}.`,
      };
  },
});
