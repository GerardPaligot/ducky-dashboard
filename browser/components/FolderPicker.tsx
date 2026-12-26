import { useQuery } from "@tanstack/react-query";
import { ChevronRight, CornerLeftUp, Folder, FolderGit2 } from "lucide-react";
import { useEffect, useState } from "react";
import { folderList, type FolderList } from "../../shared/schema/folders.ts";
import { read, Refused, remote } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";

// The folders of the Mac, one level at a time.
export function FolderPicker({
  place,
  arrive,
  checking,
  choose,
  open,
}: {
  // Ducky chooses the first one.
  place?: string;
  arrive: (step: HTMLElement | null) => void;
  checking: boolean;
  choose: (path: string) => void;
  open: (id: string) => void;
}) {
  const { close } = useDucky();
  const [text, setText] = useState("");
  const typed = text.trim();
  // Only the Mac can choose a folder that the list does not show.
  const path = !remote && /^[/~]/.test(typed) ? typed : undefined;
  const list = useQuery<FolderList>({
    queryKey: ["folders", place],
    retry: false,
    queryFn: ({ signal }) =>
      read(
        "/api/folders" + (place ? "?path=" + encodeURIComponent(place) : ""),
        folderList,
        { signal },
      ),
  });
  // A folder that cannot be opened leaves the last one on screen.
  const [last, setLast] = useState<FolderList>();
  if (list.data && list.data !== last) setLast(list.data);
  const here = list.data ?? last;
  useEffect(() => setText(""), [here?.id]);
  const enter = (id: string) => {
    if (id === place) void list.refetch();
    open(id);
  };
  const found = here?.folders.filter(
    (f) => path || f.name.toLowerCase().includes(typed.toLowerCase()),
  );
  const target = path ?? here?.id;
  return (
    <>
      <p>Choose the folder of the project on your Mac.</p>
      {list.isError && !list.isFetching && (
        <p role="alert" className="failed">
          {list.error instanceof Refused
            ? list.error.message
            : "Ducky could not list the folders."}{" "}
          <button onClick={() => list.refetch()}>Try again</button>
        </p>
      )}
      <input
        aria-label="Folder"
        placeholder={
          remote
            ? "Filter these folders"
            : "Filter these folders, or enter a path"
        }
        spellCheck={false}
        autoCapitalize="off"
        autoComplete="off"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && path) choose(path);
        }}
      />
      <div className="line place">
        {here?.parent && (
          <button className="secondary" onClick={() => enter(here.parent!)}>
            <CornerLeftUp />
            Up
          </button>
        )}
        {here && (
          <b key={here.id} ref={arrive} tabIndex={-1}>
            {here.parent ? here.name : "Home folder"}
          </b>
        )}
        {target && (
          <button className="secondary" onClick={() => choose(target)}>
            {path ? "Use this path" : "Use this folder"}
          </button>
        )}
      </div>
      <div className="catalog folders">
        {found?.map((f) => (
          <div key={f.id} className="folder">
            <button
              className="row"
              onClick={() => (f.git ? choose(f.id) : enter(f.id))}
            >
              {f.git ? <FolderGit2 /> : <Folder />}
              <span>
                <b>{f.name}</b>
                {f.git && (
                  <small>
                    Git repository {f.added && <i className="done">In Ducky</i>}
                  </small>
                )}
              </span>
              {!f.git && <ChevronRight />}
            </button>
            {f.git && (
              <button
                aria-label={"Open " + f.name}
                title={"Open " + f.name}
                onClick={() => enter(f.id)}
              >
                <ChevronRight />
              </button>
            )}
          </div>
        ))}
        {here && !found?.length && (
          <p className="muted">
            {here.folders.length
              ? "No folder here has this name."
              : "There is no other folder in this one."}
          </p>
        )}
      </div>
      <div className="line">
        <span role="status" className="muted">
          {checking
            ? "Checking the folder…"
            : list.isFetching
              ? "Reading the folders…"
              : ""}
        </span>
        <button onClick={close}>Cancel</button>
      </div>
    </>
  );
}
