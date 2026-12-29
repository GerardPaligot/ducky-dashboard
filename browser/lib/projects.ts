import { homeOf } from "../../services/none/index.ts";
import { hasAgents } from "../../shared/services.ts";
import { type SourceProject } from "../../shared/schema/projects.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type Tracker } from "../../shared/tasks.ts";

// A card of the page Projects.
export interface ProjectCard {
  id: string;
  name: string;
  source: SourceProject;
  // A folder without linked tasks has no page. Its card opens the form to choose them.
  hasPage: boolean;
  tracker?: Tracker;
  // Shown in place of the tracker.
  problem?: string;
  // The whole problem, when no page tells it.
  detail?: string;
  // What the menu offers to solve the problem. Both open the form of the folder.
  repair?: "Add it again" | "Choose tasks";
  // Only when another card has the same name.
  repository?: string;
}

type Links = Pick<Snapshot, "projects" | "unavailable">;

// The reason names the tools, or Git, and is too long for a card.
const silent = "No answer for now";

// The cards of a folder: its projects, or the folder itself without any.
function cardsOf(
  source: SourceProject,
  { projects = [], unavailable = [] }: Links,
): ProjectCard[] {
  const { id, name, outage, repository } = source;
  const lost =
    source.orchestrators.length || outage
      ? undefined
      : {
          problem: "No agent tool has it",
          detail:
            "No agent tool has this folder any more. Nothing can start in this project.",
          repair: "Add it again" as const,
        };
  const linked = [
    ...projects
      .filter((p) => p.sourceId === id)
      .map(({ id, name, outage, repository, services, tasks }) => ({
        ...{ id, name, repository, source, hasPage: true },
        tracker: tasks.tracker,
        problem: outage && silent,
        // The owner chose to have none.
        ...(hasAgents({ services }) && lost),
        // Everything answered, but not what the link says. That can still be wrong.
        ...(outage?.since && {
          problem: "Checking it again",
          detail: undefined,
        }),
      })),
    ...unavailable
      .filter((p) => p.sourceId === id)
      .map(({ id, name, repository }) => ({
        ...{ id, name, repository, source, hasPage: true },
        problem: "Not available",
        repair: "Choose tasks" as const,
        ...lost,
      })),
  ];
  if (linked.length) return linked;
  return [
    {
      ...{ id, name, repository, source, hasPage: false },
      ...(outage && {
        problem: silent,
        detail: outage.reason + " Trying again.",
        repair: "Choose tasks",
      }),
      ...lost,
    },
  ];
}

// The starred projects, the others, then the folders without linked tasks.
export function projectCards({
  sources = [],
  starred = [],
  ...links
}: Links & Pick<Snapshot, "sources" | "starred">): ProjectCard[] {
  const cards = sources.flatMap((source) => cardsOf(source, links));
  const sameName = (a: ProjectCard) =>
    cards.filter((b) => a.name.toLowerCase() === b.name.toLowerCase());
  const isStarred = (card: ProjectCard) =>
    card.hasPage && starred.includes(card.id);
  return [
    ...cards.filter(isStarred),
    ...cards.filter((c) => c.hasPage && !isStarred(c)),
    ...cards.filter((c) => !c.hasPage),
  ].map((card) => ({
    ...card,
    repository:
      sameName(card).length > 1
        ? card.repository && homeOf(card.repository)
        : undefined,
  }));
}

// Those of the sidebar, in the order of the cards. An unavailable one has nothing to
// open.
export const starredProjects = (data: Parameters<typeof projectCards>[0]) =>
  projectCards(data).filter(
    ({ id }) =>
      data.starred?.includes(id) && data.projects?.some((p) => p.id === id),
  );

// Tells it from another project with the same name.
export const fullName = ({ name, repository }: ProjectCard) =>
  repository ? `${name} in ${repository}` : name;

// The first letter or digit, without what comes before it, such as a sign or an emoji.
export const letterOf = (name: string) =>
  name
    .normalize("NFC")
    .match(/[\p{L}\p{Nd}]/u)?.[0]
    .toUpperCase() ?? "#";

// A hue in degrees that depends only on the ID, so every device has the same one.
export function hueOf(id: string) {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.codePointAt(0)!) % 1_000_003;
  // Two IDs that are almost the same get colors that are far apart.
  return (hash * 137) % 360;
}
