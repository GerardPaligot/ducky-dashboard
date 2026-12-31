import { ClickNote } from "./ClickNotes.tsx";
import { ChevronDown, Pause, Play } from "lucide-react";
import { useId, useState } from "react";
import { type LinkedProject } from "../../shared/schema/projects.ts";
import {
  pausable,
  role as roles,
  type Role,
  type ServiceStatus,
} from "../../shared/schema/services.ts";
import {
  hasAgents,
  roleNames,
  serviceNames,
  statusLine,
} from "../../shared/services.ts";
import { hasCode, hasList } from "../../shared/tasks.ts";
import { useClick } from "../lib/clicking.ts";
import { placeName } from "../../shared/state/computers.ts";
import { useDucky } from "../lib/ducky.ts";
import { since } from "../../shared/state/work.ts";
import { Status } from "./ui.tsx";

const stateOf = ({ pausedAt, problem, readAt }: ServiceStatus) =>
  pausedAt
    ? `Paused. ${readAt ? `Showing what was read ${since(readAt)}.` : "Nothing was read yet."}`
    : problem
      ? readAt && `Last read ${since(readAt)}.`
      : readAt
        ? `Read ${since(readAt)}`
        : "Not read yet";

// What a pause stops, as the button says it.
const effects = {
  tasks: "No task is read, and no planned agent starts.",
  code: "Workflows, planned agents and merges wait.",
};

function Service({
  project,
  service,
}: {
  project: LinkedProject;
  service: ServiceStatus;
}) {
  const { id, pausedAt, problem, role } = service;
  const act = useClick();
  // One after the other for each service.
  const scope = `pause ${project.id} ${role}`;
  const { data: part } = pausable.safeParse(role);
  const name = roleNames[role];
  const state = stateOf(service);
  return (
    <li>
      <div className="line">
        <div>
          <span className="label">{name}</span>
          <Status tone={pausedAt ? "idle" : problem ? "failed" : "passed"}>
            {serviceNames[id]}
          </Status>
        </div>
        {part && (
          <button
            className="secondary"
            aria-label={`${pausedAt ? "Turn on" : "Pause"} ${name.toLowerCase()}`}
            title={pausedAt ? undefined : effects[part]}
            onClick={() =>
              act({
                ...{ kind: "pause", title: project.name, scope },
                request: {
                  ...{ projectId: project.id, role: part, paused: !pausedAt },
                },
              })
            }
          >
            {pausedAt ? <Play /> : <Pause />}
            {pausedAt ? "Turn on" : "Pause"}
          </button>
        )}
      </div>
      {problem && <small className="waiting">{problem}</small>}
      {state && <small>{state}</small>}
      {pausedAt && part && <small>{effects[part]}</small>}
      <ClickNote scope={scope} />
    </li>
  );
}

// What a project does without a service of a role, for each role that has none.
const missingIn = (
  project: LinkedProject,
  on: string,
): Partial<Record<Role, string>> => ({
  ...(!hasAgents(project) && { agents: "Nothing starts an agent." }),
  ...(!hasList(project) && {
    tasks: hasAgents(project)
      ? "You write each piece of work, and there are no plans of the Chief of Staff."
      : "Without an agent tool, there is no work to write.",
  }),
  ...(!hasCode(project) && {
    code: `The work ends on ${on}, without a pull request or CI.`,
  }),
});

// The services of a project: a column at the right, or one line that opens on a phone.
export function ProjectServices({ project }: { project: LinkedProject }) {
  const { data, show } = useDucky();
  const [open, setOpen] = useState(false);
  const list = useId();
  if (!project.uses) return null;
  const missing = missingIn(project, placeName(data, project));
  const uses = project.uses.filter((s) => !missing[s.role]);
  if (!uses.length && !Object.keys(missing).length) return null;
  return (
    <section
      className={"services" + (open ? " open" : "")}
      aria-label="Services"
    >
      <button
        className="services-line"
        aria-expanded={open}
        aria-controls={list}
        onClick={() => setOpen(!open)}
      >
        {uses.length ? (
          <Status tone={uses.some((s) => s.problem) ? "failed" : "passed"}>
            {statusLine(uses)}
          </Status>
        ) : (
          "No services"
        )}
        <ChevronDown />
      </button>
      <div id={list}>
        <h2>Services</h2>
        <ul>
          {roles.options.map((role) =>
            missing[role] ? (
              <li key={role}>
                <span className="label">{roleNames[role]}</span>
                <span className="muted">None</span>
                <small>{missing[role]}</small>
              </li>
            ) : (
              uses
                .filter((service) => service.role === role)
                .map((service) => (
                  <Service
                    key={service.id}
                    project={project}
                    service={service}
                  />
                ))
            ),
          )}
        </ul>
        <button
          className="textbtn"
          onClick={() => show({ kind: "services", projectId: project.id })}
        >
          Change services
        </button>
      </div>
    </section>
  );
}
