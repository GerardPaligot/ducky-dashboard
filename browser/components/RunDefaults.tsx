import { useState } from "react";
import { type ProfileId } from "../../shared/schema/profiles.ts";
import { type OrchestratorId } from "../../shared/schema/tools.ts";
import {
  browserDefaults,
  removeDefaults,
  saveDefaults,
  standard,
  type Setup,
} from "../lib/setup.ts";
import { type AgentChoice } from "./AgentFields.tsx";

// What a run without a project starts with.
export const startOfRun = (
  job: ProfileId,
  orchestrator: OrchestratorId,
): Setup => ({
  ...(browserDefaults(job, orchestrator) ?? standard),
  orchestrator,
});

// Keeps the choices of a run without a project in this browser.
export function RunDefaults({
  job,
  choice,
}: {
  job: ProfileId;
  choice: AgentChoice;
}) {
  const [failed, setFailed] = useState(false);
  const { orchestrator } = choice.value;
  function store(change: () => void) {
    try {
      change();
      choice.fill(startOfRun(job, orchestrator), true);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }
  return (
    <div className="defaults">
      <span role="status">
        {failed
          ? "Cannot change defaults in this browser."
          : choice.changed
            ? "Changed for this launch only."
            : browserDefaults(job, orchestrator)
              ? "Defaults saved in this browser."
              : "Standard choices."}
      </span>
      <button
        disabled={choice.unavailable}
        onClick={() =>
          store(() => saveDefaults(job, orchestrator, choice.settings))
        }
      >
        Save defaults
      </button>
      <button onClick={() => store(() => removeDefaults(job, orchestrator))}>
        Reset defaults
      </button>
    </div>
  );
}
