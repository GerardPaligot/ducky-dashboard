import { chiefOf, choiceOf, noChief } from "../../shared/blocked.ts";
import {
  answererChoice,
  type AnswererChoice,
} from "../../shared/schema/blocks.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { teamId } from "../../shared/schema/team.ts";
import { teamName } from "../../shared/team.ts";
import { answererIn, answererNames } from "../lib/blocked.ts";
import { useDucky } from "../lib/ducky.ts";
import { isTeam } from "../lib/team.ts";
import { useWorkflowChange } from "../lib/workflows.ts";
import { Choose } from "./Choose.tsx";

// Who answers an agent that failed twice, or that ended its turn and needs an answer to go
// on: in a project, or in My team for the projects that do the same.
export function WhoAnswers({ project }: { project: DuckyProject }) {
  const { data, show } = useDucky();
  const { act, busy, error } = useWorkflowChange();
  const { sourceId } = project;
  const answering = data.workflows?.answering;
  const inTeam = isTeam(project);
  const ofTeam = choiceOf(answering, teamId) ?? "you";
  const choice: AnswererChoice = inTeam
    ? ofTeam
    : (choiceOf(answering, sourceId) ?? "team");
  const { missing, off } = answererIn(data, sourceId);
  const noBot = !inTeam && !chiefOf(data.bots, sourceId);
  function choose(by: AnswererChoice) {
    const next = by === "team" ? ofTeam : by;
    // Nobody else answers in a project without a Chief of Staff.
    if (by !== "you" && next === "lead" && !noBot)
      show({ kind: "answering", project, by });
    else act({ type: "answering", sourceId, by });
  }
  return (
    <>
      <Choose
        name="Who answers a blocked agent?"
        options={answererChoice.options
          .filter((id) => !(inTeam && id === "team"))
          .map((id) => ({
            value: id,
            name: answererNames[id],
            disabled: id === "lead" && noBot && choice !== id,
          }))}
        value={choice}
        choose={(by) => {
          if (!busy) choose(by);
        }}
      />
      {choice === "team" && !inTeam && (
        <small>
          {teamName} says {answererNames[ofTeam]}.
        </small>
      )}
      {off && !inTeam && (
        <small>The workflow is off here, so you answer.</small>
      )}
      {noBot && (
        <p className="missing-bot">
          {noChief} {missing && "Until then, you answer. "}
          <button
            className="secondary"
            onClick={() => show({ kind: "editBot", project, kinds: ["chief"] })}
          >
            Create a bot
          </button>
        </p>
      )}
      {error && (
        <p role="alert" className="failed">
          {error.message}
        </p>
      )}
    </>
  );
}
