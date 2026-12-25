import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { Devices } from "../components/Devices.tsx";
import { PlanSwitch } from "../components/Plans.tsx";
import { Notifications } from "../components/Notifications.tsx";
import {
  OrchestratorSelect,
  defaultOrchestrator,
  saveDefaultOrchestrator,
} from "../components/OrchestratorSelect.tsx";
import { remote, save } from "../lib/connection.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import {
  orchestratorId,
  orchestratorNames,
} from "../../shared/schema/tools.ts";

export type ConfigProps = {
  data: Snapshot;
  simulate?: (update: (old: Snapshot) => Snapshot) => void;
  saved: (project?: DuckyProject) => void;
};

export function Settings({
  data,
  simulate,
  saved,
  pause,
}: ConfigProps & {
  // Absent while a change is being saved.
  pause?: (paused: boolean) => void;
}) {
  const all = data.sources ?? [];
  const demo = !!simulate;
  const [preferred, setPreferred] = useState(() => defaultOrchestrator(demo));
  const enabled = all.filter((p) => p.enabled).map((p) => p.id);
  const [draft, setDraft] = useState<string[]>();
  const ids = draft ?? enabled;
  const mutation = useMutation({
    mutationFn: async () => {
      if (simulate)
        simulate((old) => ({
          ...old,
          sources: old.sources?.map((p) => ({
            ...p,
            enabled: ids.includes(p.id),
          })),
        }));
      else
        await save("/api/selection", data.csrf, {
          ids,
          listed: all.map((p) => p.id),
        });
    },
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
          saveDefaultOrchestrator(demo, value);
        }}
      />
      {data.plans && <PlanSwitch paused={data.plans.paused} pause={pause} />}
      {!demo && !remote && <Devices csrf={data.csrf} />}
      {(demo || remote) && <Notifications csrf={data.csrf} demo={demo} />}
    </>
  );
}
