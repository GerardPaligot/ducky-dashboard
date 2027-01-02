import { settingNames } from "../../shared/setting-names.ts";
import { ClickNote } from "./ClickNotes.tsx";
import { chiefOf, choiceOf, letsChief, noChief } from "../../shared/blocked.ts";
import {
  answererChoice,
  type AnswererChoice,
} from "../../shared/schema/blocks.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { linkOf } from "../../shared/follow-sync.ts";
import { teamNameOf } from "../../shared/team.ts";
import { answererIn, answererNames } from "../../shared/state/blocked.ts";
import { useDucky } from "../lib/ducky.ts";
import { isTeam } from "../lib/team.ts";
import { useWorkflowChange } from "../lib/workflows.ts";
import { Choose } from "./Choose.tsx";

// Who answers an agent that failed twice, or that ended its turn and needs an answer to go
// on: in a project, or in a team for its projects that do the same.
export function WhoAnswers({ project }: { project: DuckyProject }) {
  const { data, show } = useDucky();
  const { act } = useWorkflowChange();
  const { sourceId } = project;
  const form = "answers " + sourceId;
  const answering = data.workflows?.answering;
  const inTeam = isTeam(project);
  // Without a team, there is nothing to do the same as.
  const team = inTeam ? undefined : linkOf(data, sourceId)?.team;
  const teamName = team && teamNameOf(data, team);
  const ofTeam = (team && choiceOf(answering, team)) ?? "you";
  const choice: AnswererChoice =
    choiceOf(answering, sourceId) ?? (team ? "team" : "you");
  const { missing, off } = answererIn(data, sourceId);
  const noBot = !inTeam && !chiefOf(data.bots, sourceId);
  function choose(by: AnswererChoice) {
    const next = by === "team" ? ofTeam : by;
    // Nobody else answers in a project without a Chief of Staff.
    if (by !== "you" && letsChief(next) && !noBot)
      show({ kind: "answering", project, by });
    else act({ type: "answering", sourceId, by }, form);
  }
  return (
    <>
      <Choose
        name={settingNames.answer}
        options={answererChoice.options
          .filter((id) => team || id !== "team")
          .map((id) => ({
            value: id,
            name: id === "team" ? `Same as ${teamName}` : answererNames[id],
            disabled: id !== "team" && letsChief(id) && noBot && choice !== id,
          }))}
        value={choice}
        choose={choose}
      />
      {choice === "team" && (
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
      <ClickNote form={form} />
    </>
  );
}
