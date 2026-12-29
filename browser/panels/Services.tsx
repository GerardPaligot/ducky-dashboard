import { Dialog } from "@base-ui/react/dialog";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import {
  AgentsChoice,
  CodeChoice,
  CrashesChoice,
  crashesReady,
  TasksChoice,
  toolList,
  type Crashes,
} from "../components/ServiceChoices.tsx";
import { client, holding } from "../lib/client.ts";
import { read, Refused, send } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { useGone } from "../lib/gone.ts";
import { type Popup } from "../lib/popup.ts";
import { useSaved } from "../lib/saved.ts";
import { folderCheck, type FolderCheck } from "../../shared/schema/folders.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type ServicesRequest } from "../../shared/schema/services.ts";
import { type FoundList, type TaskSource } from "../../shared/schema/tasks.ts";
import { usesTool } from "../../shared/services.ts";
import { tasksIn } from "../../services/index.ts";
import {
  listServices,
  sameSource,
  sourceLink,
  type Tracker,
} from "../../shared/tasks.ts";

type Props = { projectId: string };

// The services of a project that is in Ducky.
function Services({ projectId }: Props) {
  const { data } = useDucky();
  // Kept with the form, so a refresh changes no choice.
  const [project] = useState(() =>
    data.projects?.find((p) => p.id === projectId),
  );
  const check = useQuery<FolderCheck>({
    queryKey: ["folder", project?.sourceId],
    enabled: !!project,
    retry: false,
    gcTime: 0,
    // A tool that does not answer can come back while the form is open.
    refetchInterval: ({ state }) =>
      state.data?.tools.some((t) => t.problem) ? 15000 : false,
    queryFn: ({ signal }) =>
      read(
        "/api/folder?path=" + encodeURIComponent(project!.sourceId),
        folderCheck,
        { signal },
      ),
  });
  if (!project)
    return <Dialog.Title>This project is not in Ducky any more</Dialog.Title>;
  return (
    <>
      <Dialog.Title>Services of {project.name}</Dialog.Title>
      {check.data ? (
        <Form project={project} folder={check.data} />
      ) : check.isFetching ? (
        <p role="status">Checking the folder…</p>
      ) : (
        <p role="alert" className="failed">
          {check.error instanceof Refused
            ? check.error.message
            : "Ducky could not check the folder of this project."}{" "}
          <button onClick={() => check.refetch()}>Check again</button>
        </p>
      )}
    </>
  );
}

function Form({
  project,
  folder,
}: {
  project: DuckyProject;
  folder: FolderCheck;
}) {
  const { close, finish, notify, report } = useDucky();
  const gone = useGone();
  const saved = useSaved();
  const { tools } = folder;
  const { services, tasks: before } = project;
  // A project from before the services has every tool that knows its folder.
  const [used] = useState(() =>
    tools
      .filter(
        (t) => usesTool(project, t.id) && (services.agents.tools || t.known),
      )
      .map((t) => t.id),
  );
  const [chosen, setChosen] = useState(used);
  const [tracker, setTracker] = useState<Tracker>(before.tracker);
  const [found, setFound] = useState<Partial<Record<Tracker, FoundList>>>(() =>
    before.kind && before.id
      ? {
          [before.tracker]: {
            ...{ id: before.id, kind: before.kind, name: project.name },
          },
        }
      : {},
  );
  const list = found[tracker];
  const [crashes, setCrashes] = useState<Crashes>(services.crashes?.app);
  const [opened, setOpened] = useState<
    Partial<Record<"tools" | "tasks" | "crashes", boolean>>
  >({});
  const { label, lists, words } = tasksIn({ tracker });
  const tasks: TaskSource | undefined = !lists
    ? { tracker }
    : list && { tracker, kind: list.kind, id: list.id };
  const usable = chosen.some((id) => !tools.find((t) => t.id === id)?.problem);
  const open = {
    tools: !chosen.length,
    tasks: !tasks,
    crashes: !crashesReady(crashes),
    ...opened,
  };
  const saving = useMutation({
    mutationKey: holding("services"),
    mutationFn: (request: ServicesRequest) =>
      send("/api/projects/services", request, "The services were not saved."),
    async onSuccess() {
      await saved();
      if (!gone.current) finish();
      report("Services saved");
    },
    onError(error) {
      if (gone.current) notify(error.message, true);
      // One tool may have the folder now.
      return client.invalidateQueries({ queryKey: ["folder"] });
    },
  });
  const busy = saving.isPending;
  const toggle = (id: keyof typeof open) => () =>
    setOpened({ ...opened, [id]: !open[id] });
  const adding = tools
    .filter((t) => chosen.includes(t.id) && !t.known && !used.includes(t.id))
    .map((t) => t.id);
  const removed = used.filter((id) => !chosen.includes(id));
  const moved = tasks && !sameSource(tasks, before);
  const ready = chosen.length > 0 && !!tasks && crashesReady(crashes);
  return (
    <>
      <fieldset disabled={busy}>
        <AgentsChoice
          tools={tools}
          chosen={chosen}
          open={open.tools}
          toggle={toggle("tools")}
          onChange={(next) => {
            setChosen(next);
            setOpened({ ...opened, tools: true });
            saving.reset();
          }}
          notes={
            <>
              {adding.length > 0 && (
                <small>Ducky adds the folder to {toolList(adding)}.</small>
              )}
              {removed.length > 0 && (
                <small className="waiting">
                  Agents at work in {toolList(removed)} stay on the page until
                  they end. Bots and planned agents that use it need another
                  tool.
                </small>
              )}
            </>
          }
        />
        <TasksChoice
          open={open.tasks}
          toggle={toggle("tasks")}
          tracker={tracker}
          options={listServices(project.repository).map((s) => [
            s.tracker,
            s.label,
          ])}
          onTracker={(next) => {
            setTracker(next);
            setOpened({ ...opened, tasks: true });
            saving.reset();
          }}
          onChosen={(source) => {
            setFound({ ...found, [tracker]: source });
            setOpened({ ...opened, tasks: false });
            saving.reset();
          }}
          text={
            <>
              <b className={tasks ? "" : "waiting"}>
                {lists ? (list?.name ?? "Choose " + lists.what) : label}
              </b>
              {tasks && (
                <small>
                  {words.readers ?? sourceLink({ ...project, tasks }).label}
                </small>
              )}
              {moved && (
                <small>
                  The bots, the workflow, the history and the worktrees of the
                  project stay.
                </small>
              )}
            </>
          }
        />
        <CodeChoice repository={project.repository} />
        <CrashesChoice
          value={crashes}
          open={open.crashes}
          toggle={toggle("crashes")}
          onChange={(value) => {
            setCrashes(value);
            setOpened({ ...opened, crashes: true });
            saving.reset();
          }}
        />
        {chosen.length > 0 && !usable && (
          <p role="alert" className="waiting">
            {toolList(chosen)} does not answer now, so nothing can start in this
            project.
          </p>
        )}
        {saving.isError && (
          <p role="alert" className="failed">
            {saving.error.message}
          </p>
        )}
      </fieldset>
      <div className="line mt-5">
        <button disabled={busy} onClick={close}>
          Cancel
        </button>
        <button
          className="primary"
          disabled={busy || !ready}
          onClick={() =>
            saving.mutate({
              ...{ projectId: project.id, tools: chosen, tasks: tasks! },
              app: crashes?.trim(),
            })
          }
        >
          {busy ? "Checking…" : saving.isError ? "Try again" : "Save"}
        </button>
      </div>
    </>
  );
}

export const services: Popup<Props> = {
  className: "project-form",
  Content: Services,
};
