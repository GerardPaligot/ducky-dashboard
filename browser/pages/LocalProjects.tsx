import { useMutation } from "@tanstack/react-query";
import { FolderCog } from "lucide-react";
import { useState } from "react";
import { send } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { useSaved } from "../lib/saved.ts";
import { type View } from "../lib/view.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";

function LocalProjects() {
  const { data } = useDucky();
  const saved = useSaved();
  const all = data.sources ?? [];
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
        Choose which projects supply agents to Ducky. The list comes from Paseo
        and Orca. A project that you add there stays hidden until you select it.
        Hiding a project preserves its workspace links.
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
    </>
  );
}

export const localProjects: View<"Local projects"> = {
  name: "Local projects",
  icon: FolderCog,
  group: "Configuration",
  hasAddress: true,
  noRun: true,
  Content: LocalProjects,
};
