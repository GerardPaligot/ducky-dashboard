import { useMutation } from "@tanstack/react-query";
import { Settings2 } from "lucide-react";
import { useState } from "react";
import { Devices } from "../components/Devices.tsx";
import { PlanSwitch } from "../components/Plans.tsx";
import { Notifications } from "../components/Notifications.tsx";
import {
  OrchestratorSelect,
  defaultOrchestrator,
  saveDefaultOrchestrator,
} from "../components/OrchestratorSelect.tsx";
import { Version } from "../components/Version.tsx";
import { demoMode, remote, send } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { useSaved } from "../lib/saved.ts";
import { type View } from "../lib/view.ts";
import {
  orchestratorId,
  orchestratorNames,
} from "../../shared/schema/tools.ts";

function Settings() {
  const { data } = useDucky();
  const saved = useSaved();
  const all = data.sources ?? [];
  const [preferred, setPreferred] = useState(defaultOrchestrator);
  const enabled = all.filter((p) => p.enabled).map((p) => p.id);
  const [draft, setDraft] = useState<string[]>();
  const ids = draft ?? enabled;
  const mutation = useMutation({
    mutationFn: () =>
      send("/api/selection", { ids, listed: all.map((p) => p.id) }),
    onSuccess: () => saved(),
  });
  return (
    <>
      <h2>
        Projects
        <code>
          {ids.length} of {all.length} selected
        </code>
      </h2>
      <p className="muted">
        Choose which projects supply agents to Ducky. New projects stay hidden
        until you select them. Hiding a project preserves its workspace links.
      </p>
      <div className="panel">
        {all.map((p) => (
          <label key={p.id} className="row select-project">
            <input
              type="checkbox"
              checked={ids.includes(p.id)}
              disabled={mutation.isPending}
              onChange={(e) => {
                setDraft(
                  e.target.checked
                    ? [...ids, p.id]
                    : ids.filter((id) => id !== p.id),
                );
                mutation.reset();
              }}
            />
            <span>
              <b>{p.name}</b>
              <small>
                {p.orchestrators.map((id) => orchestratorNames[id]).join(" · ")}
              </small>
              <small>
                {p.enabled
                  ? (p.repository ?? "GitHub origin unavailable")
                  : "Excluded from Ducky"}
              </small>
            </span>
            <code>
              {p.workspaceCount}{" "}
              {p.workspaceCount === 1 ? "workspace" : "workspaces"}
            </code>
          </label>
        ))}
        {!all.length && <p className="empty">No projects available.</p>}
      </div>
      {mutation.isError && (
        <p role="alert" className="failed">
          {mutation.error.message}
        </p>
      )}
      <div className="flex items-center justify-end gap-2 mt-4">
        <button
          disabled={!draft || mutation.isPending}
          onClick={() => setDraft(undefined)}
        >
          Reset
        </button>
        <button
          className="primary"
          disabled={!draft || mutation.isPending}
          onClick={() => mutation.mutate()}
        >
          {mutation.isPending ? "Saving…" : "Save selection"}
        </button>
      </div>
      <OrchestratorSelect
        label="Default orchestrator"
        options={orchestratorId.options}
        value={preferred}
        onChange={(value) => {
          setPreferred(value);
          saveDefaultOrchestrator(value);
        }}
      />
      {data.plans && <PlanSwitch paused={data.plans.paused} />}
      {!remote && <Devices />}
      {(demoMode || remote) && <Notifications />}
      <Version />
    </>
  );
}

export const settings: View<"Settings"> = {
  name: "Settings",
  icon: Settings2,
  group: "Configuration",
  hasAddress: true,
  noRun: true,
  Content: Settings,
};
