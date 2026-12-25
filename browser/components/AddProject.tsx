import { Dialog } from "@base-ui/react/dialog";
import { useMutation, useQuery } from "@tanstack/react-query";
import { FolderGit2, Plus } from "lucide-react";
import { useState } from "react";
import { AddProjectChoices } from "./AddProjectChoices.tsx";
import { client } from "../lib/client.ts";
import { read, Refused, remote, send } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { useSaved } from "../lib/saved.ts";
import { useSettled } from "../lib/settled.ts";
import {
  folderCheck,
  folderList,
  type FolderCheck,
} from "../../shared/schema/folders.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";

// The value of the list for a folder that no tool knows. A path is never empty.
const another = "";

export function AddProject() {
  const { data } = useDucky();
  const saved = useSaved();
  const known = data.sources ?? [];
  const [visible, setVisible] = useState(false);
  const [sourceId, setSourceId] = useState(another);
  const [path, setPath] = useState("");
  const typed = path.trim();
  const settled = useSettled(typed);
  const isPath = /^[/~]/.test(typed);
  const target = sourceId || (isPath ? typed : "");
  const check = useQuery<FolderCheck>({
    queryKey: ["folder", target],
    enabled: visible && !!target && (!!sourceId || settled === typed),
    retry: false,
    // The form starts from its answer, so an old one must not be shown first.
    gcTime: 0,
    // A tool that does not answer can come back while the form is open.
    refetchInterval: ({ state }) =>
      state.data?.tools.some((t) => t.problem) ? 15000 : false,
    queryFn: ({ signal }) =>
      read("/api/folder?path=" + encodeURIComponent(target), folderCheck, {
        signal,
      }),
  });
  const beside = useQuery({
    queryKey: ["folders"],
    enabled: visible && !sourceId && !remote,
    retry: false,
    queryFn: ({ signal }) => read("/api/folders", folderList, { signal }),
  });
  const mutation = useMutation<DuckyProject, Error, object>({
    mutationFn: async (request) =>
      (await send("/api/projects", request)).project,
    onSuccess: saved,
    // One tool may have the folder now, so only the other one is still missing.
    onError: () => client.invalidateQueries({ queryKey: ["folder"] }),
  });
  const busy = mutation.isPending;
  const found = beside.data?.folders.filter(
    (f) =>
      isPath || (f.name + f.id).toLowerCase().includes(typed.toLowerCase()),
  );
  function choose(id: string) {
    setSourceId(id);
    setPath("");
    mutation.reset();
  }
  return (
    <Dialog.Root
      open={visible}
      onOpenChange={(value) => {
        if (busy) return;
        if (value)
          choose(
            (known.find((p) => p.enabled && p.repository) ?? known[0])?.id ??
              another,
          );
        setVisible(value);
      }}
    >
      <Dialog.Trigger className="primary">
        <Plus />
        Add project
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Backdrop className="backdrop" />
        <Dialog.Popup className="popup project-form">
          <Dialog.Title>Add project</Dialog.Title>
          <fieldset disabled={busy}>
            <div className="label">1 · Project</div>
            <select
              aria-label="Project"
              value={sourceId}
              onChange={(e) => choose(e.target.value)}
            >
              {known.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {p.enabled ? "" : " (not enabled)"}
                </option>
              ))}
              <option value={another} disabled={remote}>
                Another folder on this Mac
              </option>
            </select>
            {remote && (
              <small>
                From this device, you can choose only a project that Paseo or
                Orca already knows. Another folder needs the page on your Mac,
                because Ducky does not show its folders to other devices.
              </small>
            )}
            {!sourceId && !remote && (
              <>
                <input
                  aria-label="Folder"
                  placeholder="Name, or path such as ~/projects/app"
                  spellCheck={false}
                  autoCapitalize="off"
                  value={path}
                  onChange={(e) => {
                    setPath(e.target.value);
                    mutation.reset();
                  }}
                />
                <small>
                  Choose a Git folder that Ducky found beside your projects, or
                  enter a path.
                </small>
                {!isPath && (
                  <div className="catalog" aria-live="polite">
                    {beside.isPending ? (
                      <p>Looking for Git folders…</p>
                    ) : beside.isError ? (
                      <button onClick={() => beside.refetch()}>
                        Cannot list the folders. Retry
                      </button>
                    ) : !found?.length ? (
                      <p>No other Git folder found. Enter its path.</p>
                    ) : (
                      found.map((f) => (
                        <button
                          key={f.id}
                          className="row"
                          onClick={() => setPath(f.id)}
                        >
                          <FolderGit2 />
                          <span>
                            <b>{f.name}</b>
                            <small>{f.id}</small>
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </>
            )}
            {target && !check.data && !check.isError && (
              <p role="status">Checking the folder…</p>
            )}
            {check.isError && (
              <p role="alert" className="failed">
                {check.error instanceof Refused
                  ? check.error.message
                  : "Ducky could not check this folder."}{" "}
                <button onClick={() => check.refetch()}>Check again</button>
              </p>
            )}
          </fieldset>
          {check.data ? (
            <AddProjectChoices
              key={check.data.id}
              folder={check.data}
              busy={busy}
              failure={mutation.error?.message}
              onChange={mutation.reset}
              onSubmit={mutation.mutate}
            />
          ) : (
            <div className="line mt-5">
              <Dialog.Close>Cancel</Dialog.Close>
            </div>
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
