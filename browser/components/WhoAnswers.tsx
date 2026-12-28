import { answeringOf, chiefOf } from "../../shared/blocked.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { answererNames } from "../lib/blocked.ts";
import { useDucky } from "../lib/ducky.ts";
import { useWorkflowChange } from "../lib/workflows.ts";
import { MissingBot } from "./BotChoice.tsx";

// Who answers an agent of a plan that ended its turn and needs an answer to go on.
export function WhoAnswers({
  project,
  final,
}: {
  project: DuckyProject;
  // The bot of the final check, which then also answers.
  final?: string;
}) {
  const { data, show } = useDucky();
  const { act, busy, error } = useWorkflowChange();
  const { sourceId } = project;
  const { by } = answeringOf(data.workflows?.answering, sourceId);
  const chief = chiefOf(data.bots, sourceId, final);
  return (
    <>
      <label>
        Who answers a blocked agent?
        <select
          value={by}
          // Without a Chief of Staff, only the way back stays open.
          disabled={!chief && by === "you"}
          onChange={(e) => {
            if (busy) return;
            if (e.target.value === "lead") show({ kind: "answering", project });
            else act({ type: "answering", sourceId, by: "you" });
          }}
        >
          {Object.entries(answererNames).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <small>
        {by === "you"
          ? "The task waits for you, and you answer its agent."
          : "The Chief of Staff looks at the agent. It answers what the task, the plan or the rules of the project already settle, and asks you everything else. Choose You to stop this. No answer is sent after that, also when it was already written."}
      </small>
      {!chief && (
        <MissingBot
          uses={["block-checker"]}
          create={() => show({ kind: "editBot", project, kinds: ["chief"] })}
        />
      )}
      {error && (
        <p role="alert" className="failed">
          {error.message}
        </p>
      )}
    </>
  );
}
