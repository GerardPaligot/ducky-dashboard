import {
  orchestratorId,
  orchestratorNames,
  type OrchestratorId,
} from "../../shared/schema/tools.ts";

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

// The tool a form starts with. After that, only the user changes it.
export function firstOrchestrator(
  demo: boolean,
  tools: readonly OrchestratorId[],
): OrchestratorId {
  const preferred = defaultOrchestrator(demo);
  return tools.includes(preferred) ? preferred : (tools[0] ?? preferred);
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
        <small role="alert">
          {orchestratorNames[value]} is not available for this project. Wait for
          it{options.length > 0 && ", or choose another tool"}.
        </small>
      )}
    </>
  );
}
