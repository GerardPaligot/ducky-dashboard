import { Dialog } from "@base-ui/react/dialog";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";
import { AddProjectChoices } from "../components/AddProjectChoices.tsx";
import { FolderPicker } from "../components/FolderPicker.tsx";
import { client, holding } from "../lib/client.ts";
import { read, Refused, send } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { useGone } from "../lib/gone.ts";
import { refreshAccounts } from "../lib/launch.ts";
import { type Popup } from "../lib/popup.ts";
import { useSaved } from "../lib/saved.ts";
import { addedNotice, sendCopy, type Places } from "../lib/team.ts";
import {
  folderCheck,
  type FolderCheck,
  type FolderList,
} from "../../shared/schema/folders.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type CopyRequest } from "../../shared/schema/team.ts";

// What the form sends: the project, then the bots of My team that it starts with.
export type Adding = {
  request: object;
  copy?: CopyRequest;
  places: Places;
};

// The project was added, and stays.
class NotCopied extends Error {
  project?: DuckyProject;
  constructor(message: string, project?: DuckyProject) {
    super(message);
    this.project = project;
  }
}

// The folder to start with, when the owner chose its project already.
type Props = { folder?: string };

function AddProject({ folder }: Props) {
  const { finish, go, notify, report } = useDucky();
  const gone = useGone();
  const saved = useSaved();
  // The folder whose content is on screen. At first, Ducky chooses it.
  const [place, setPlace] = useState<string>();
  // The list that the owner opened it from.
  const [last, setLast] = useState<FolderList>();
  const [chosen, setChosen] = useState(folder);
  const check = useQuery<FolderCheck>({
    queryKey: ["folder", chosen],
    enabled: !!chosen,
    retry: false,
    // The form starts from its answer, so an old one must not be shown first.
    gcTime: 0,
    // A tool that does not answer can come back while the form is open.
    refetchInterval: ({ state }) =>
      state.data?.tools.some((t) => t.problem) ? 15000 : false,
    queryFn: ({ signal }) =>
      read("/api/folder?path=" + encodeURIComponent(chosen!), folderCheck, {
        signal,
      }),
  });
  // The project that is in Ducky since a first try, without the bots that it had to get.
  const [landed, setLanded] = useState<{ project?: DuckyProject }>();
  function leave(project?: DuckyProject) {
    if (gone.current) return;
    finish();
    go("Projects", project?.id);
  }
  const mutation = useMutation<DuckyProject | undefined, Error, Adding>({
    mutationKey: holding("add-project"),
    async mutationFn({ request, copy }) {
      const { project } = landed ?? (await send("/api/projects", request));
      if (copy)
        await sendCopy(copy).catch((error) => {
          throw new NotCopied(error.message, project);
        });
      return project;
    },
    async onSuccess(project, { copy }) {
      await saved();
      leave(project);
      const added = project ? "Project linked" : "Project added";
      report(copy ? `${added}, ${addedNotice(copy)}` : added);
    },
    async onError(error) {
      if (error instanceof NotCopied) {
        setLanded({ project: error.project });
        void refreshAccounts();
        await saved();
        if (gone.current)
          notify(
            `The project is in Ducky, but its bots were not copied. ${error.message}`,
            true,
          );
      } else if (gone.current) notify(error.message, true);
      // One tool may have the folder now, so only the other one is still missing.
      return client.invalidateQueries({ queryKey: ["folder"] });
    },
  });
  // After the first one, each new step takes the focus. A field would open the
  // keyboard of a phone.
  const started = useRef(false);
  const arrive = useCallback((step: HTMLElement | null) => {
    if (step && started.current) step.focus();
    if (step) started.current = true;
  }, []);
  function choose(id?: string) {
    if (id && id === chosen) void check.refetch();
    setChosen(id);
    mutation.reset();
  }
  const problem = check.isError && !check.isFetching && (
    <p role="alert" className="failed">
      {check.error instanceof Refused
        ? check.error.message
        : "Ducky could not check this folder."}{" "}
      <button onClick={() => check.refetch()}>Check again</button>
    </p>
  );
  return (
    <>
      <Dialog.Title>Add project</Dialog.Title>
      {problem}
      {check.data ? (
        <AddProjectChoices
          key={check.data.id}
          folder={check.data}
          arrive={arrive}
          busy={mutation.isPending}
          failure={mutation.error?.message}
          held={
            mutation.isPending || mutation.isSuccess
              ? mutation.variables.places
              : undefined
          }
          landed={!!landed}
          onChange={mutation.reset}
          onLeave={() => choose()}
          onDone={() => leave(landed?.project)}
          onSubmit={mutation.mutate}
        />
      ) : folder && chosen === folder && !check.isFetched ? (
        <p role="status">Checking the folder…</p>
      ) : (
        <FolderPicker
          place={place}
          last={last}
          arrive={arrive}
          checking={check.isFetching}
          choose={choose}
          open={(id, from) => {
            setPlace(id);
            setLast(from);
            setChosen(undefined);
          }}
        />
      )}
    </>
  );
}

export const addProject: Popup<Props> = {
  className: "project-form",
  Content: AddProject,
};
