import { useMutation } from "@tanstack/react-query";
import { toolName } from "../../shared/tool-names.ts";
import { checkTool } from "../lib/tools.ts";
import { type AgentChoice } from "./AgentFields.tsx";

// The tool that the agent runs in. One that is gone stays selected, because only the owner
// changes the choice.
export function ProviderField({ choice }: { choice: AgentChoice }) {
  const { missing, offered, settings, value } = choice;
  const { orchestrator } = value;
  const { provider } = settings;
  const tools = (offered.data ?? []).filter((t) => !t.unread);
  const others = tools.filter((t) => t.id !== provider);
  const checking = useMutation({
    mutationFn: (provider: string) =>
      checkTool({ ...{ orchestrator, provider }, computer: choice.computer }),
  });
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
      {[{ id: provider, problem: missing }, ...others].map(
        ({ id, problem }) =>
          problem && (
            <small key={id} role={id === provider ? "alert" : undefined}>
              {problem}{" "}
              <button
                disabled={checking.isPending}
                onClick={() => checking.mutate(id)}
              >
                Check again
              </button>
            </small>
          ),
      )}
      {checking.error && <small role="alert">{checking.error.message}</small>}
    </div>
  );
}
