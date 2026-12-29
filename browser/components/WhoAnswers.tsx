import { asksOnly } from "../../shared/asking.ts";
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

const reads = `The Chief of Staff reads what the agent wrote and its work, and answers it. ${asksOnly}`;

const stops =
  "Choose You to stop this. No answer is sent after that, also when it was already written.";

const waits = "The task waits for you, and you answer its agent.";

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
  const { by, missing, off } = answererIn(data, sourceId);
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
      <label>
        Who answers a blocked agent?
        <select
          value={choice}
          onChange={(e) => {
            if (!busy) choose(answererChoice.parse(e.target.value));
          }}
        >
          {answererChoice.options
            .filter((id) => !(inTeam && id === "team"))
            .map((id) => (
              <option
                key={id}
                value={id}
                disabled={id === "lead" && noBot && choice !== id}
              >
                {answererNames[id]}
              </option>
            ))}
        </select>
      </label>
      {inTeam ? (
        <>
          <small>
            {ofTeam === "lead" ? `${reads} ${stops}` : waits} This is for each
            project with <b>{answererNames.team}</b>.
          </small>
          <small>A project without a Chief of Staff stays on You.</small>
        </>
      ) : (
        <>
          <small>
            {choice === "team" && `${teamName} says ${answererNames[ofTeam]}. `}
            {by === "lead"
              ? `${reads} ${stops}`
              : off
                ? "The workflow of this project is off, so nobody else answers until it is on."
                : missing
                  ? "You answer here."
                  : waits}
          </small>
          {noBot && (
            <p className="missing-bot">
              {noChief} {missing && "Until then, the task waits for you. "}
              <button
                className="secondary"
                onClick={() =>
                  show({ kind: "editBot", project, kinds: ["chief"] })
                }
              >
                Create a bot
              </button>
            </p>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="failed">
          {error.message}
        </p>
      )}
    </>
  );
}
