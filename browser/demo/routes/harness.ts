import { changedBy, chosenIn, harnessOf } from "../../../shared/harness.ts";
import {
  type HarnessCheck,
  type HarnessRequest,
} from "../../../shared/schema/harness.ts";
import { type ProfileId } from "../../../shared/schema/profiles.ts";
import { isTeamId } from "../../../shared/schema/team.ts";
import { type OrchestratorId } from "../../../shared/schema/tools.ts";
import { withHarness } from "../../../shared/harness.ts";
import { pluginProblem, plugins } from "../data/tools.ts";
import { Refusal, type Call, type Route } from "../route.ts";
import { settle } from "../starts.ts";
import { change, read } from "../state.ts";

export const harness: Route[] = [
  {
    method: "GET",
    path: "/api/harness/plugins",
    answer: () => plugins,
  },
  {
    method: "GET",
    path: "/api/harness/check",
    answer({ query }): HarnessCheck {
      const of = (name: string) => query.get(name) ?? "";
      const chosen = chosenIn(
        harnessOf(of("sourceId"), read()),
        of("profile") as ProfileId,
        of("provider"),
      );
      if (!chosen) return { state: "ready" };
      const { plugin, skill } = chosen;
      const found = pluginProblem(
        {
          orchestrator: of("orchestrator") as OrchestratorId,
          ...{ provider: of("provider"), account: of("account") },
        },
        ...([plugin, skill] as const),
      );
      return found
        ? {
            ...{ state: found.plugin.why, reason: found.reason },
            ...{ plugin, skill },
          }
        : { state: "ready" };
    },
  },
  {
    method: "POST",
    path: "/api/harness",
    answer({ value }: Call<HarnessRequest>) {
      const { harness, named = [], place } = value;
      const data = read();
      const all = (data.sources ?? []).map((s) => s.id);
      const changed = changedBy(all, data, place, harness);
      if (isTeamId(place) && changed.join() !== named.join())
        throw new Refusal(
          409,
          "Other projects change now. Check their names, then save again.",
        );
      change((old) =>
        settle({
          ...old,
          harnesses: withHarness(old.harnesses, place, harness),
        }),
      );
    },
  },
];
