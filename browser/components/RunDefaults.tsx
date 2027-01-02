import { useState } from "react";
import { type ProfileId } from "../../shared/schema/profiles.ts";
import { type OrchestratorId } from "../../shared/schema/tools.ts";
import { browserDefaults, removeDefaults, saveDefaults } from "../lib/setup.ts";
import { standard } from "../../shared/first-bot.ts";
import { type AgentChoice } from "./AgentFields.tsx";
import { type Setup } from "../../shared/start-build.ts";

// What a run without a project starts with.
export const startOfRun = (
  use: ProfileId,
  orchestrator: OrchestratorId,
): Setup => ({
  ...(browserDefaults(use, orchestrator) ?? standard),
  orchestrator,
});

// Keeps the choices of a run without a project in this browser.
export function RunDefaults({
  use,
  choice,
}: {
  use: ProfileId;
  choice: AgentChoice;
}) {
  const [failed, setFailed] = useState(false);
  const { orchestrator } = choice.value;
  function store(change: () => void) {
    try {
      change();
      choice.fill(startOfRun(use, orchestrator), true);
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
            : browserDefaults(use, orchestrator)
              ? "Defaults saved in this browser."
              : "Standard choices."}
      </span>
      <button
        disabled={choice.unavailable}
        onClick={() =>
          store(() => saveDefaults(use, orchestrator, choice.settings))
        }
      >
        Save defaults
      </button>
      <button onClick={() => store(() => removeDefaults(use, orchestrator))}>
        Reset defaults
      </button>
    </div>
  );
}
