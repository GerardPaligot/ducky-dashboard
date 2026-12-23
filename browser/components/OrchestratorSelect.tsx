import {
  orchestratorId,
  orchestratorNames,
  type OrchestratorId,
} from "../../shared/schema.ts";

const defaultKey = (demo: boolean) =>
  `ducky.${demo ? "demo" : "live"}.orchestrator`;

export function defaultOrchestrator(demo: boolean): OrchestratorId {
  try {
    return (
      orchestratorId.safeParse(localStorage.getItem(defaultKey(demo))).data ??
      "paseo"
    );
  } catch {
    return "paseo";
  }
}

export function saveDefaultOrchestrator(demo: boolean, value: OrchestratorId) {
  try {
    localStorage.setItem(defaultKey(demo), value);
  } catch {
    // The choice then lasts until the page reloads.
  }
}

export function OrchestratorSelect({
  label = "Orchestrator",
  options,
  value,
  onChange,
}: {
  label?: string;
  options: readonly OrchestratorId[];
  value: OrchestratorId;
  onChange: (value: OrchestratorId) => void;
}) {
  return (
    <label>
      {label}
      <select
        value={value}
        onChange={(e) => onChange(orchestratorId.parse(e.target.value))}
      >
        {options.map((id) => (
          <option key={id} value={id}>
            {orchestratorNames[id]}
          </option>
        ))}
      </select>
    </label>
  );
}
