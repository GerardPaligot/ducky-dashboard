import { Dialog } from "@base-ui/react/dialog";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";
import { AddProjectChoices } from "../components/AddProjectChoices.tsx";
import { FolderPicker } from "../components/FolderPicker.tsx";
import { client, holding } from "../lib/client.ts";
import { folderQuery } from "../../shared/state/computers.ts";
import { computerOf } from "../../shared/places.ts";
import { read, Refused, send } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { useGone } from "../lib/gone.ts";
import { type Popup } from "../lib/popup.ts";
import { useSaved } from "../lib/saved.ts";
import { sendTeam } from "../lib/team.ts";
import {
  folderCheck,
  type FolderCheck,
  type FolderList,
} from "../../shared/schema/folders.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type TeamRequest } from "../../shared/schema/team.ts";

// What the form sends: the project, then how it follows a team.
export type Adding = {
  request: object;
  // Saves what the project needs first, and gives what the request says of it.
  before?: () => Promise<object>;
  follow?: {
    request: Extract<TeamRequest, { type: "follow" }>;
    // What the form showed.
    seen: string;
    // The name of the team.
    team: string;
  };
};

// The project was added, and stays.
class NotFollowing extends Error {
  team: string;
  project?: DuckyProject;
  constructor(message: string, team: string, project?: DuckyProject) {
    super(message);
    this.team = team;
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
  const [computer, setComputer] = useState(folder && computerOf(folder));
  const check = useQuery<FolderCheck>({
    queryKey: ["folder", computer, chosen],
    enabled: !!chosen,
    retry: false,
    // The form starts from its answer, so an old one must not be shown first.
    gcTime: 0,
    // A tool that does not answer can come back while the form is open.
    refetchInterval: ({ state }) =>
      state.data?.tools.some((t) => t.problem) ? 15000 : false,
    queryFn: ({ signal }) =>
      read(
        "/api/folder" + folderQuery({ path: chosen, computer }),
        folderCheck,
        {
          signal,
        },
      ),
  });
  // The project that is in Ducky since a first try, and that had to follow a team.
  const [landed, setLanded] = useState<{ project?: DuckyProject }>();
  function leave(project?: DuckyProject) {
    if (gone.current) return;
    finish();
    go("Projects", project?.id);
  }
  const mutation = useMutation<DuckyProject | undefined, Error, Adding>({
    mutationKey: holding("add-project"),
    async mutationFn({ before, request, follow }) {
      const { project } = await send("/api/projects", {
        ...request,
        ...(await before?.()),
      });
      if (!follow) return project;
      const confirm = await sendTeam({
        ...follow.request,
        seen: follow.seen,
      }).catch((error) => {
        throw new NotFollowing(error.message, follow.team, project);
      });
      if (confirm)
        throw new NotFollowing(
          "What this project gets is different from what this form showed. Try again to see it.",
          follow.team,
          project,
        );
      return project;
    },
    async onSuccess(project, { follow }) {
      await saved();
      leave(project);
      const added = project ? "Project linked" : "Project added";
      report(follow ? `${added}, and it follows ${follow.team}` : added);
    },
    async onError(error) {
      if (error instanceof NotFollowing) {
        setLanded({ project: error.project });
        await saved();
        if (gone.current)
          notify(
            `The project is in Ducky, but it does not follow ${error.team}. ${error.message}`,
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
          computer={computer}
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
          leaveTo={(id) => {
            setComputer(id);
            setPlace(undefined);
            setLast(undefined);
            choose();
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
