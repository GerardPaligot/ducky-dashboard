import { toolName } from "../../shared/tool-names.ts";
import { type AgentChoice } from "./AgentFields.tsx";

// The tool that the agent runs in. One that is gone stays selected, because only the owner
// changes the choice.
export function ProviderField({ choice }: { choice: AgentChoice }) {
  const { offered, settings, value } = choice;
  const { orchestrator } = value;
  const { provider } = settings;
  const tools = offered.data ?? [];
  const isListed = tools.some((t) => t.id === provider);
  return (
    <div>
      <label>
        Provider
        <select
          value={provider}
          onChange={(e) => choice.change({ provider: e.target.value })}
        >
          {!isListed && (
            <option value={provider}>
              {toolName({ orchestrator, provider })}
            </option>
          )}
          {tools.map(({ id, name, problem }) => (
            <option key={id} value={id} disabled={!!problem}>
              {name}
            </option>
          ))}
        </select>
      </label>
      {offered.isError && (
        <small role="alert">
          {offered.error.message}{" "}
          <button
            disabled={offered.isFetching}
            onClick={() => {
              void offered.refetch();
              if (choice.accounts.query.isError)
                void choice.accounts.query.refetch();
            }}
          >
            Try again
          </button>
        </small>
      )}
      {/* The account below says it for the selected one. */}
      {tools.map(
        ({ id, problem }) =>
          problem && id !== provider && <small key={id}>{problem}</small>,
      )}
    </div>
  );
}
