import { teamId, type CopyRequest } from "../shared/schema/team.ts";
import { orchestratorNames, providerNames } from "../shared/schema/tools.ts";
import { copyOf, copyProblem, isCopied } from "../shared/team.ts";
import { type Context } from "./context.ts";
import { readAccounts } from "./launch.ts";
import { notInDucky } from "./messages.ts";
import { ok, refuse, type Answer } from "./route.ts";
import { type Projects } from "./services.ts";

// Whether bots and their workflow can be saved here: in a project, or in My team.
export const takesBots = (
  projects: Pick<Projects, "enabled">,
  sourceId: string,
) => sourceId === teamId || projects.enabled().has(sourceId);

// Why a project cannot use the setup of one of these bots now.
async function whyUnusable(
  { directory, services }: Context,
  { bots, to }: CopyRequest,
): Promise<Answer | undefined> {
  const catalog = await directory();
  const source = catalog.sources.find((s) => s.project.id === to);
  const known = new Map<string, ReturnType<typeof readAccounts>>();
  for (const { name, settings } of bots) {
    const { account: wanted, orchestrator: id, provider } = settings;
    if (catalog.errors.includes(id))
      return refuse(502, `${name}: ${catalog.reasons[id]}`);
    const tool = services.orchestrators.find((o) => o.id === id);
    if (!tool || !source?.handles[id])
      return refuse(
        409,
        `${name} uses ${orchestratorNames[id]}, which does not have this project. Choose another tool for ${name}, or leave it out.`,
      );
    const key = `${id} ${provider}`;
    const read = known.get(key) ?? readAccounts(tool, provider);
    known.set(key, read);
    const accounts = await read;
    if (!Array.isArray(accounts))
      return refuse(accounts.status, `${name}: ${accounts.body.error}`);
    const account = accounts.find((a) => a.id === wanted);
    const what = `${providerNames[provider]} account of ${name}`;
    if (account?.unread)
      return refuse(
        502,
        `${orchestratorNames[id]} could not check the ${what}. Try again.`,
      );
    if (!account?.usable)
      return refuse(
        409,
        `The ${what} is signed out or not in ${orchestratorNames[id]} any more. Choose another account for ${name}, or leave it out.`,
      );
  }
}

export async function copyTeam(
  ducky: Context,
  request: CopyRequest,
): Promise<Answer> {
  const { bots, limits, projects, team, workflows } = ducky;
  const { from, to } = request;
  const settled = () =>
    !projects.enabled().has(from === teamId ? to : from)
      ? refuse(403, notInDucky)
      : isCopied(request, bots.list())
        ? ok()
        : undefined;
  const early =
    settled() ??
    (to === teamId ? undefined : await whyUnusable(ducky, request));
  if (early) return early;
  // Nothing below waits, so no other request comes between these checks and the copy.
  const late = settled();
  if (late) return late;
  const places = {
    bots: bots.list(),
    limits: limits.get(),
    workflows: { saved: workflows.list(), rules: workflows.rules(), runs: [] },
  };
  // Without a linked project, no bot can write a design there yet.
  const { repository } = projects.list().find((p) => p.sourceId === to) ?? {};
  const problem = copyProblem(request, places, repository);
  if (problem) return refuse(409, problem);
  team.save(to, copyOf(request, places));
  return ok();
}
