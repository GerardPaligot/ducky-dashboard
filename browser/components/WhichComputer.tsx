import { computerOf, type ComputerId } from "../../shared/places.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type OrchestratorId } from "../../shared/schema/tools.ts";
import { type Draft } from "./AgentActions.tsx";
import {
  placesOf,
  runsOnOf,
  toolsAt,
  whereName,
} from "../../shared/state/computers.ts";
import { useDucky } from "../lib/ducky.ts";
import { useKept } from "../lib/forms.ts";

// This Mac has no ID, and a field needs a value.
const mac = "";

export function ComputerField({
  label = "Computer",
  places,
  value,
  fixed,
  choose,
}: {
  label?: string;
  places: (ComputerId | undefined)[];
  value?: ComputerId;
  // Its work already has a place.
  fixed?: boolean;
  choose: (computer?: ComputerId) => void;
}) {
  const { data } = useDucky();
  const shown = places.includes(value) ? places : [...places, value];
  return (
    <label>
      {label}
      <select
        value={value ?? mac}
        disabled={fixed}
        onChange={(e) => choose(e.target.value || undefined)}
      >
        {shown.map((id) => (
          <option key={id ?? mac} value={id ?? mac}>
            {id ? whereName(data, id) : "This Mac"}
          </option>
        ))}
      </select>
    </label>
  );
}

// The computer of a start, which everything after it follows. `tools` are those of the place
// where the project runs.
export function useWhichComputer({
  agent,
  draft,
  project,
  sourceId,
  tools,
}: {
  // The agent that gets the work stays where it is.
  agent?: Agent;
  draft?: Draft;
  project?: DuckyProject;
  // The one of a run without a project on screen, which goes where this one runs.
  sourceId?: string;
  tools: OrchestratorId[];
}) {
  const { data } = useDucky();
  const usual = runsOnOf(data, sourceId);
  const { challenge, plan, source } = draft ?? {};
  const [chosen, choose] = useKept("computer", () => {
    if (plan) return plan.request.computer ?? mac;
    // Its branch is perhaps only there.
    const author =
      source?.kind === "PR" &&
      data.agents.find(
        (a) =>
          a.prNumber === source.value.number &&
          a.branch === source.value.branch,
      );
    return (author ? computerOf(author.id) : usual) ?? mac;
  });
  const design = challenge?.design.id;
  const follows = agent
    ? { computer: computerOf(agent.id) }
    : design
      ? data.assignments?.find((a) => a.requestId === design)
      : undefined;
  const computer = !project
    ? usual
    : follows
      ? follows.computer
      : chosen || undefined;
  const places = project ? placesOf(data, project.sourceId) : [];
  const isFixed = !!follows;
  return {
    computer,
    name: whereName(data, computer),
    where: computer && { computer },
    tools: project ? toolsAt(data, project, computer) : tools,
    // Nothing to choose with one place, and no name for this Mac alone.
    field: project && (places.length > 1 || computer) && (
      <>
        <ComputerField
          places={places}
          value={computer}
          fixed={isFixed || places.length < 2}
          choose={(id) => choose(id ?? mac)}
        />
        {isFixed && computer && (
          <small>It stays on the computer of the work before it.</small>
        )}
      </>
    ),
  };
}
