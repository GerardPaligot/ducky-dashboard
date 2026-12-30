import {
  authorReasons,
  eligibleAgents,
  isLaunchBranch,
} from "../shared/launch.ts";
import { plain } from "../shared/names.ts";
import { type AuthorOffer } from "../shared/schema/conflicts.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { provider } from "../shared/schema/tools.ts";
import { expandHome } from "./config.ts";
import { hashOf } from "./leads.ts";
import { uncheckedTools } from "./messages.ts";
import { type ToolReads } from "./orchestrators/guarded.ts";
import { describeAgents, type Catalog } from "./orchestrators/index.ts";
import { ownerOf } from "./publish.ts";
import { type Projects, type Services } from "./services.ts";
import { busy } from "./worktrees.ts";

// Before the start, in a tool that cannot name an agent with it. Ducky stores no title,
// so it keeps only a hash of the name.
export function expectName(
  { namesAtStart }: ToolReads,
  projects: Projects,
  requestId: string,
  name: string,
) {
  if (!namesAtStart) projects.expectName(requestId, hashOf(plain(name)));
}

// Names an agent that just started, in the same tools. Nothing else depends on it, so
// after a failure the page only says that the name was not set.
export async function nameAgent(
  { namesAtStart, rename }: ToolReads,
  projects: Projects,
  {
    requestId,
    agentId,
    name,
  }: Record<"requestId" | "agentId" | "name", string>,
) {
  if (namesAtStart) return;
  try {
    await rename(agentId, name);
  } catch {
    return;
  }
  projects.setNamed(requestId);
}

// The agents of a project that can receive a message now.
export const readyAgents = async (
  projects: Projects,
  project: DuckyProject,
  catalog: Catalog,
  assignments: Assignment[],
  failed = false,
) =>
  eligibleAgents(
    {
      ...{ tasks: [], prs: [], errors: {} },
      projects: [project],
      assignments,
      publications: projects.publications(),
      agents: await describeAgents(catalog, project.sourceId),
    },
    project.id,
    failed,
  );

// Finds the agent that wrote a pull request, if it can work on it now. The page only
// shows it. The launch checks the agent again.
export async function findAuthor(
  services: Pick<Services, "git" | "readBranch">,
  projects: Projects,
  project: DuckyProject,
  catalog: Catalog,
  { branch }: PR,
  // For a message that is about to be sent. It must not block itself.
  sending?: string,
): Promise<AuthorOffer> {
  if (catalog.errors.length) return { reason: uncheckedTools(catalog) };
  const agents = await describeAgents(catalog, project.sourceId);
  const assignments = projects
    .allAssignments()
    .filter((a) => a.requestId !== sending);
  const first = assignments.find(
    (a) => !a.existingAgentId && isLaunchBranch(a.requestId, branch),
  );
  const guests = new Set(
    assignments.filter((a) => a.worktreeId).map((a) => a.agentId),
  );
  const author =
    agents.find((a) => a.id === first?.agentId) ??
    ownerOf(
      agents.filter((a) => a.branch === branch && !guests.has(a.id)),
      assignments,
    );
  if (!author?.workspace) return { reason: authorReasons.unknown };
  if (["running", "waiting"].includes(author.status))
    return { reason: authorReasons.working };
  if (busy(catalog, author.workspace.id, assignments, projects.publications()))
    return { reason: authorReasons.occupied };
  const ready = await readyAgents(projects, project, catalog, assignments);
  if (!author.cwd || !ready.some((a) => a.id === author.id))
    return { reason: authorReasons.unavailable };
  if (author.branch !== branch) return { reason: authorReasons.branch };
  const { git } = services;
  try {
    const cwd = expandHome(author.cwd);
    if (await git.uncommitted(cwd)) return { reason: authorReasons.dirty };
    const head = await git.head(cwd);
    if (
      (await git.beyondOrigin(cwd, head)) &&
      !(await services.readBranch(project.repository, branch, head, "fresh"))
        .pushed
    )
      return { reason: authorReasons.unsent };
  } catch {
    return { reason: authorReasons.unreadable };
  }
  return { id: author.id };
}

// The conversations of tasks that can get a message now. They only read, so it does not
// matter who else works in their worktree.
export const readyTalks = async (catalog: Catalog, sourceId: string) =>
  (await describeAgents(catalog, sourceId)).flatMap((agent) => {
    const { data } = provider.safeParse(agent.provider.split("/")[0]);
    return data && agent.talk && !["running", "waiting"].includes(agent.status)
      ? [{ ...agent, provider: data }]
      : [];
  });

// The agents that wait for an answer inside their turn.
export const askingAgents = async (catalog: Catalog, sourceId: string) =>
  (await describeAgents(catalog, sourceId)).flatMap((agent) => {
    const { data } = provider.safeParse(agent.provider.split("/")[0]);
    return data && agent.status === "waiting"
      ? [{ ...agent, provider: data }]
      : [];
  });
