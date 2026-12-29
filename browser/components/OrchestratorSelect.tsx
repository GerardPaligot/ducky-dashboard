import { firstTool } from "../../services/index.ts";
import {
  orchestratorId,
  orchestratorNames,
  type OrchestratorId,
} from "../../shared/schema/tools.ts";
import { stored } from "../lib/connection.ts";

const defaultKey = stored("orchestrator");

export function defaultOrchestrator(): OrchestratorId {
  try {
    return (
      orchestratorId.safeParse(localStorage.getItem(defaultKey)).data ??
      firstTool()
    );
  } catch {
    return firstTool();
  }
}

// The tool a form starts with. After that, only the user changes it.
export function firstOrchestrator(
  tools: readonly OrchestratorId[],
): OrchestratorId {
  const preferred = defaultOrchestrator();
  return tools.includes(preferred) ? preferred : (tools[0] ?? preferred);
}

export function saveDefaultOrchestrator(value: OrchestratorId) {
  try {
    localStorage.setItem(defaultKey, value);
  } catch {
    // The choice then lasts until the page reloads.
  }
}

export const missingTool = (
  tool: OrchestratorId,
  options: readonly OrchestratorId[],
  where = "for this project",
) =>
  `${orchestratorNames[tool]} is not available ${where}. Wait for it${options.length ? ", or choose another tool" : ""}.`;

export function OrchestratorSelect({
  label = "Orchestrator",
  options,
  value,
  where,
  onChange,
}: {
  label?: string;
  options: readonly OrchestratorId[];
  value: OrchestratorId;
  // Where a tool is missing, unless it is a project.
  where?: string;
  onChange: (value: OrchestratorId) => void;
}) {
  const missing = !options.includes(value);
  return (
    <>
      <label>
        {label}
        <select
          value={value}
          onChange={(e) => onChange(orchestratorId.parse(e.target.value))}
        >
          {missing && (
            <option value={value} disabled>
              {orchestratorNames[value]}
            </option>
          )}
          {options.map((id) => (
            <option key={id} value={id}>
              {orchestratorNames[id]}
            </option>
          ))}
        </select>
      </label>
      {missing && (
        <small role="alert">{missingTool(value, options, where)}</small>
      )}
    </>
  );
}
