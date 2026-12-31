import { codeOf, codeServices, tasksIn } from "../../services/index.ts";
import { type LinkedProject } from "../schema/projects.ts";
import { type Snapshot } from "../schema/snapshot.ts";
import { type Missing } from "../schema/state.ts";
import { orchestratorId } from "../schema/tools.ts";
import { serviceNames, usesTool } from "../services.ts";
import { hasCode, hasList } from "../tasks.ts";
import { sources } from "./labels.ts";
import { hasProblem, isUnsure } from "./needs.ts";

// How the last refresh of an answer went.
export type Reading = {
  at: number;
  behind: boolean;
  failing: boolean;
  restarted?: true;
};

// What Ducky saved of the overview or of a project, before `pageOf`.
export type Kept = { data: Snapshot; last: Reading };

// They never hide anything that needs the owner.
const harmless = ["screenshots", "backup"];

const errorsIn = ({ errors }: Snapshot) =>
  (Object.entries(errors) as [string, string | undefined][]).filter(
    (entry): entry is [string, string] =>
      !!entry[1] && !harmless.includes(entry[0]),
  );

// Whether a notice of the overview can be about this project.
function uses(project: LinkedProject, place: string) {
  const tool = orchestratorId.safeParse(place);
  if (tool.success) return usesTool(project, tool.data);
  const code = codeServices().some((s) =>
    [s.errors, s.account].includes(place),
  );
  if (code && hasCode(project)) {
    const { account, errors } = codeOf(project.repository);
    if ([account, errors].includes(place)) return true;
  }
  if (place === "findings" || place === "health") return hasCode(project);
  return hasList(project) && tasksIn(project.tasks).errors === place;
}

const ducky = (reason: string, projectId?: string): Missing => ({
  ...{ source: "ducky", name: "Ducky", reason },
  ...(projectId && { projectId }),
});

// The sources that did not answer, so that an empty list never says that nothing needs the
// owner. `views` are the projects that the answer read.
export function missingIn(
  overview: Snapshot,
  last: Reading,
  views: (Kept & { projectId: string })[],
  projectId?: string,
): Missing[] {
  const isAsked = ({ id }: { id: string }) => !projectId || id === projectId;
  const projects = (overview.projects ?? []).filter(isAsked);
  const unavailable = (overview.unavailable ?? []).filter(isAsked);
  const found: Missing[] = [
    ...errorsIn(overview)
      .filter(([place]) => !projectId || projects.some((p) => uses(p, place)))
      .map(([source, reason]) => ({
        ...{ source, name: sources[source] ?? source, reason },
      })),
    ...views.flatMap(({ data, projectId }) =>
      errorsIn(data).map(([source, reason]) => ({
        ...{ source, name: sources[source] ?? source, reason, projectId },
      })),
    ),
    ...projects
      .filter((project) => isUnsure(project, overview))
      .flatMap((project): Missing[] => {
        const own = { projectId: project.id };
        const whole = { source: "project", name: project.name, ...own };
        const services = (project.uses ?? []).filter(hasProblem);
        const known = [
          ...(project.outage
            ? [{ ...whole, reason: project.outage.reason }]
            : []),
          ...services.map(({ id, problem }) => ({
            ...{ source: id, name: serviceNames[id], reason: problem!, ...own },
          })),
        ];
        return known.length
          ? known
          : [
              {
                ...whole,
                reason: "Ducky could not read everything in this project.",
              },
            ];
      }),
    ...unavailable.map(({ detail, id, name }) => ({
      ...{ source: "project", name, reason: detail, projectId: id },
    })),
    ...(last.failing ? [ducky("Ducky could not refresh its data.")] : []),
    ...(last.restarted
      ? [ducky("Ducky started again and has not read its sources yet.")]
      : []),
    ...views.flatMap(({ last, projectId }) => [
      ...(last.failing
        ? [ducky("Ducky could not refresh this project.", projectId)]
        : []),
      ...(last.restarted
        ? [
            ducky(
              "Ducky started again and has not read this project yet.",
              projectId,
            ),
          ]
        : []),
    ]),
  ];
  const isSame = (a: Missing, b: Missing) =>
    a.source === b.source && a.projectId === b.projectId;
  return found.filter(
    (line, i) => found.findIndex((other) => isSame(line, other)) === i,
  );
}
