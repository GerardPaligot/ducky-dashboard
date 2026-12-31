import { basename } from "node:path";
import { z } from "zod";
import { changedBy, chosenIn, harnessOf } from "../../shared/harness.ts";
import { computerId } from "../../shared/places.ts";
import { accountId } from "../../shared/schema/accounts.ts";
import { resourceId } from "../../shared/schema/basics.ts";
import {
  harnessRequest,
  type FoundPlugins,
  type HarnessCheck,
  type PluginList,
} from "../../shared/schema/harness.ts";
import { profiles } from "../../shared/schema/profiles.ts";
import { isTeamId } from "../../shared/schema/team.ts";
import { toolRef } from "../../shared/schema/tools.ts";
import { toolName } from "../../shared/tool-names.ts";
import { installedPlugins } from "../computers/skills.ts";
import { nameIn } from "../elsewhere.ts";
import { chooseAccount } from "../launch-accounts.ts";
import { checkoutAt, noFolder, runsOn } from "../located.ts";
import { notInDucky } from "../messages.ts";
import { ok, refuse, type Routes } from "../route.ts";
import { takesBots } from "../team.ts";
import { inTime, usualAccount } from "../tools.ts";

const toolNames = { claude: "Claude Code", codex: "Codex" };

const asked = toolRef.extend({
  sourceId: resourceId,
  profile: z.enum(profiles.map((p) => p.id)),
  account: accountId.optional(),
  computer: computerId.optional(),
});

// Which plugins the owner can choose, if a start has its plugin, and the choice of a harness.
export const harness: Routes = (ducky) => {
  const { harnesses, projects, services, team } = ducky;
  async function found(provider: "claude" | "codex"): Promise<FoundPlugins> {
    const problem = `Ducky could not read the plugins of ${toolNames[provider]} on this computer. You can write a name.`;
    const plugins = await inTime(
      installedPlugins(services.disk, services.home, provider),
    ).catch(() => undefined);
    return plugins ? { plugins } : { problem };
  }
  return [
    {
      method: "GET",
      path: "/api/harness/plugins",
      async answer() {
        const [claude, codex] = await Promise.all([
          ...[found("claude"), found("codex")],
        ]);
        return ok({ claude, codex } satisfies PluginList);
      },
    },
    {
      method: "GET",
      path: "/api/harness/check",
      async answer({ query }) {
        const parsed = asked.safeParse(Object.fromEntries(query));
        const orchestrator = services.orchestrators.find(
          (o) => o.id === parsed.data?.orchestrator,
        );
        if (!parsed.success || !orchestrator)
          return refuse(400, "Choose a use and a tool.");
        const { data } = parsed;
        const { profile, provider, sourceId } = data;
        if (!projects.enabled().has(sourceId)) return refuse(403, notInDucky);
        const chosen = chosenIn(harnessOf(sourceId), profile, provider);
        if (!chosen) return ok({ state: "ready" } satisfies HarnessCheck);
        const { computer = runsOn(projects, { sourceId }).computer } = data;
        const root = checkoutAt(projects, { sourceId }, { computer })?.root;
        if (!root) return refuse(409, noFolder);
        const account = await chooseAccount(
          ...([services, orchestrator, projects, sourceId] as const),
          { ...data, computer },
        );
        if (typeof account !== "string") return account;
        const { plugin, skill } = chosen;
        try {
          const lacks = await services.tools!.lacking(
            { orchestrator: orchestrator.id, provider, account },
            {
              ...{ computer, profile, root, sourceId },
              account: data.account ?? usualAccount,
              skill: `${plugin}:${skill}`,
            },
          );
          return ok(
            (lacks?.plugin
              ? {
                  ...{ state: lacks.plugin.why, reason: lacks.reason },
                  ...{ plugin, skill },
                }
              : { state: "ready" }) satisfies HarnessCheck,
          );
        } catch {
          return refuse(
            502,
            `Ducky could not check the plugin ${plugin} of ${toolName(data)} on ${nameIn(services, computer)}. Try again.`,
          );
        }
      },
    },
    {
      method: "POST",
      path: "/api/harness",
      touches: "ducky",
      answer({ value }) {
        const parsed = harnessRequest.safeParse(value);
        if (!parsed.success)
          return refuse(
            400,
            "Check the plugins and the skills, then save again. If this page was open since before an update of Ducky, refresh it first.",
          );
        const { harness, named = [], place } = parsed.data;
        if (!takesBots(ducky, place)) return refuse(403, notInDucky);
        const changed = changedBy(
          [...projects.enabled()],
          { harnesses: harnesses.list(), follows: team.follows() },
          place,
          harness,
        );
        if (
          isTeamId(place) &&
          (named.length !== changed.length ||
            changed.some((id) => !named.includes(id)))
        ) {
          const linked = projects.list();
          return {
            status: 409,
            body: {
              error:
                "Other projects change now. Check their names, then save again.",
              projects: changed.map((id) => ({
                id,
                name:
                  linked.find((p) => p.sourceId === id)?.name ?? basename(id),
              })),
            },
          };
        }
        if (harness) harnesses.save({ place, harness });
        else harnesses.remove(place);
        return ok();
      },
    },
  ];
};
