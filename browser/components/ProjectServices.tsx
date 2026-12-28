import { useMutation } from "@tanstack/react-query";
import { ChevronDown, Pause, Play } from "lucide-react";
import { useId, useState } from "react";
import { type LinkedProject } from "../../shared/schema/projects.ts";
import {
  pausable,
  type PauseRequest,
  type ServiceStatus,
} from "../../shared/schema/services.ts";
import { roleNames, serviceNames, statusLine } from "../../shared/services.ts";
import { send } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { since } from "../lib/work.ts";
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
  crashes: "No crash is read.",
};

function Service({
  project,
  service,
}: {
  project: LinkedProject;
  service: ServiceStatus;
}) {
  const { id, pausedAt, problem, role } = service;
  const { refresh } = useDucky();
  const change = useMutation({
    mutationFn: (request: PauseRequest) =>
      send("/api/projects/pause", request, "Nothing was changed."),
    onSettled: () => refresh(),
  });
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
            disabled={change.isPending}
            onClick={() =>
              change.mutate({
                ...{ projectId: project.id, role: part, paused: !pausedAt },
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
      {change.isError && (
        <small role="alert" className="failed">
          {change.error.message}
        </small>
      )}
    </li>
  );
}

// The services of a project: a column at the right, or one line that opens on a phone.
export function ProjectServices({ project }: { project: LinkedProject }) {
  const { show } = useDucky();
  const [open, setOpen] = useState(false);
  const list = useId();
  const { uses = [] } = project;
  if (!uses.length) return null;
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
        <Status tone={uses.some((s) => s.problem) ? "failed" : "passed"}>
          {statusLine(uses)}
        </Status>
        <ChevronDown />
      </button>
      <div id={list}>
        <h2>Services</h2>
        <ul>
          {uses.map((service) => (
            <Service key={service.id} project={project} service={service} />
          ))}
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
