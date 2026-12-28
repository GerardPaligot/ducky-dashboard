import { Dialog } from "@base-ui/react/dialog";
import { ArrowLeft, Check, TriangleAlert, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { healthItem, redOf } from "../shared/health.ts";
import { needsDecision } from "../shared/lessons.ts";
import { type WorktreePlace } from "../shared/schema/worktrees.ts";
import { Age } from "./components/Age.tsx";
import { CleanUpOffer } from "./components/CleanUpOffer.tsx";
import { GithubNotice } from "./components/GithubUse.tsx";
import { Header } from "./components/Header.tsx";
import { NeedsYou, NewNeeds } from "./components/NeedsYou.tsx";
import { ProjectChats } from "./components/ProjectChat.tsx";
import { Sidebar } from "./components/Sidebar.tsx";
import { StarButton } from "./components/StarButton.tsx";
import { Busy } from "./components/TaskState.tsx";
import { Empty } from "./components/ui.tsx";
import { useFilter } from "./components/useFilter.tsx";
import { useAway } from "./lib/away.ts";
import { isHeld } from "./lib/client.ts";
import { demoMode, Refused, remote, Unreachable } from "./lib/connection.ts";
import { DuckyContext, type Ducky } from "./lib/ducky.ts";
import { againAt } from "./lib/github.ts";
import { sources } from "./lib/labels.ts";
import { useMedia } from "./lib/media.ts";
import {
  attentionSpot,
  openFromHash,
  pageHash,
  projectHash,
  projectRoute,
  worktreeHash,
  worktreeRoute,
  type Overlay,
  type Page,
  type ProjectTab,
} from "./lib/navigation.ts";
import { needs as needsIn } from "./lib/needs.ts";
import { useNotice } from "./lib/notice.ts";
import { type Popup } from "./lib/popup.ts";
import { projectCards } from "./lib/projects.ts";
import { noticesFor } from "./lib/services.ts";
import { useSnapshots } from "./lib/snapshots.ts";
import { useUpdate } from "./lib/update.ts";
import { type View } from "./lib/view.ts";
import { projectFor, taskEntry, type Entry } from "./lib/work.ts";
import { useWorktrees } from "./lib/worktrees.ts";
import { pages } from "./pages/index.ts";
import { Offline, PairDevice } from "./pages/Pairing.tsx";
import * as dialogs from "./panels/index.ts";

function pageFromHash(): Page {
  const hash = location.hash.split("/")[0];
  // The address of a page that is gone. Old links still use it.
  if (hash === "#local-projects") return "Projects";
  return pages.find((p) => pageHash(p.name) === hash)?.name ?? "Overview";
}

const taskOf = ({ kind, value }: Entry) =>
  kind === "Task"
    ? value.id
    : kind === "Workflow" || kind === "Design"
      ? value.taskId
      : undefined;

export function App() {
  const [page, setPage] = useState(pageFromHash);
  const [projectId, setProjectId] = useState(projectRoute().projectId);
  const [taskId, setTaskId] = useState(projectRoute().taskId);
  const [projectTab, setProjectTab] = useState(projectRoute().tab);
  const [worktreePlace, setWorktreePlace] = useState(worktreeRoute);
  const [overlay, setOverlay] = useState<Overlay>();
  const [wanted, setWanted] = useState(openFromHash);
  const [spot, setSpot] = useState<string>();
  const [collapsed, setCollapsed] = useState(false);
  const [, setClosings] = useState(0);
  // The panel of what needs the owner: beside the page where it fits, or over it.
  const [beside, setBeside] = useState(
    localStorage.getItem("needs") !== "hidden",
  );
  const [over, setOver] = useState(false);
  const fits = useMedia("(min-width: 1121px)");
  // It does not come back by itself in a small window.
  useEffect(() => {
    if (fits) setOver(false);
  }, [fits]);
  const filter = useFilter();
  const notice = useNotice();
  const away = useAway(demoMode);
  const { live, ...snapshots } = useSnapshots(projectId, taskId);
  const { data, detail, project, refresh, tasks } = snapshots;
  const needs = useMemo(() => needsIn(data), [live.data, data.starred]);
  const worktrees = useWorktrees(page, notice);
  const update = useUpdate(notice.report);
  const view: View<Page> = pages.find((p) => p.name === page)!;

  useEffect(() => {
    function back() {
      const route = projectRoute();
      setPage(pageFromHash());
      setProjectId(route.projectId);
      setTaskId(route.taskId);
      setProjectTab(route.tab);
      setWorktreePlace(worktreeRoute());
      setOverlay(undefined);
      setOver(false);
      setWanted(openFromHash());
      filter.setQuery("");
    }
    // The service worker cannot change the address of an open page.
    const tapped = (event: MessageEvent) => {
      if (typeof event.data?.hash === "string") location.hash = event.data.hash;
    };
    const worker = navigator.serviceWorker;
    window.addEventListener("hashchange", back);
    worker?.addEventListener("message", tapped);
    worker?.startMessages();
    return () => {
      window.removeEventListener("hashchange", back);
      worker?.removeEventListener("message", tapped);
    };
  }, []);

  function show(next?: Overlay) {
    if (isHeld()) return;
    setOverlay(next);
    setOver(false);
  }
  function go(next: Page, id?: string) {
    show();
    setPage(next);
    setProjectId(id);
    setTaskId(undefined);
    setProjectTab(undefined);
    setWorktreePlace({});
    setSpot(undefined);
    const { hasAddress }: View<Page> = pages.find((p) => p.name === next)!;
    history.replaceState(
      null,
      "",
      location.pathname +
        location.search +
        (id ? projectHash(id) : hasAddress ? pageHash(next) : ""),
    );
    filter.setQuery("");
    document.querySelector("main")?.scrollTo(0, 0);
  }
  const tabHash = (id: string, tab?: ProjectTab, place?: WorktreePlace) =>
    tab === "Worktrees"
      ? worktreeHash({ ...place, projectId: id })
      : projectHash(id, { workflow: tab === "Workflow" });
  function viewTask(id?: string) {
    if (id === taskId) return;
    const url = id
      ? projectHash(projectId!, { taskId: id })
      : tabHash(projectId!, projectTab, worktreePlace);
    // The tab behind the task stays the same.
    if (id && !taskId) history.pushState(history.state, "", url);
    else history.replaceState(history.state, "", url);
    setTaskId(id);
  }
  function showTab(tab?: ProjectTab, id = projectId!) {
    setProjectTab(tab);
    setWorktreePlace({});
    history.replaceState(null, "", tabHash(id, tab));
  }
  // Not every page has its address while it is on screen, and Back needs it.
  function keepAddress() {
    if (!location.hash.startsWith(pageHash(page)))
      history.replaceState(null, "", pageHash(page));
  }
  function showWorktrees(place: WorktreePlace) {
    keepAddress();
    location.hash = worktreeHash(place);
    document.querySelector("main")?.scrollTo(0, 0);
  }
  function open(asked: Entry, place = show) {
    // Only one that waits for the owner has a card.
    if (asked.kind === "Lesson" && !needsDecision(asked.value)) {
      const { projectId } = asked.value;
      go("Projects", projectId);
      showTab("Workflow", projectId);
      return;
    }
    if (asked.kind === "Roadmap" || asked.kind === "Lesson") {
      go("Projects", asked.value.projectId);
      setSpot(asked.value.id);
      return;
    }
    // Every page of its projects says it, so the one on screen stays.
    if (asked.kind === "Branch") {
      const { id } = asked.value;
      const here = project && healthItem(project.repository) === id;
      go("Projects", (here ? project : projectFor(asked, data))?.id);
      setSpot(id);
      return;
    }
    const entry = onTask(asked);
    const task = entry.kind === "Task" ? entry.value.id : undefined;
    // Only a task of the project on screen has an address there.
    if (
      project &&
      task &&
      (task === snapshots.task?.id || tasks.some((t) => t.id === task))
    ) {
      place();
      viewTask(task);
    } else place({ kind: "inspect", entry });
  }

  // A workflow or a design is shown on its task.
  function onTask(asked: Entry) {
    const id = taskOf(asked);
    const task = id && [...tasks, ...data.tasks].find((t) => t.id === id);
    return task ? taskEntry(task) : asked;
  }
  // Goes to a project from the panel, and Back returns to where the owner was. Without an
  // item, it shows everything that needs the owner there.
  function visit(id?: string, asked?: Entry) {
    // Where it is in another tab of the project.
    const place = !asked
      ? attentionSpot
      : asked.kind === "Branch" ||
          asked.kind === "Lesson" ||
          asked.kind === "Roadmap"
        ? asked.value.id
        : undefined;
    // Only these tabs have an address to return to.
    if (place && projectTab && id === projectId)
      history.pushState(null, "", projectHash(id!));
    if (asked && (!id || id === projectId)) return open(asked);
    if (id && id !== projectId) {
      keepAddress();
      history.pushState(null, "", projectHash(id));
      go("Projects", id);
    }
    setOver(false);
    if (!asked || place) return setSpot(place);
    // The lists of the project are not here yet, but the overview knows this.
    const held = data.held?.find((h) => h.projectId === id);
    const own = held?.tasks.find((t) => t.id === taskOf(asked));
    if (!own || own.linkedOnly)
      return show({ kind: "inspect", entry: onTask(asked) });
    setTaskId(own.id);
    history.replaceState(null, "", projectHash(id!, { taskId: own.id }));
  }

  const shown: Overlay | undefined =
    overlay ?? (taskId ? { kind: "task" } : undefined);
  const popup: Popup<any> | undefined = shown && dialogs[shown.kind];
  function close() {
    const origin = popup?.origin?.(shown);
    if (origin) open(origin);
    else if (overlay) show();
    else viewTask();
  }

  useEffect(() => {
    if (!wanted) return;
    const entry = snapshots.card(wanted.item);
    // A branch is always known, also before it broke.
    const known =
      entry && (entry.kind !== "Branch" || redOf(entry.value) !== undefined);
    // The page may still show what it knew before the notification.
    if (!known && live.dataUpdatedAt < wanted.at) {
      live.refetch();
      return;
    }
    setWanted(undefined);
    history.replaceState(null, "", location.pathname + location.search);
    if (entry) open(entry);
    else notice.notify("This item is no longer open");
  }, [wanted, live.dataUpdatedAt]);
  useEffect(() => {
    const shortcut = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (!shown) show({ kind: "search" });
      }
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  });

  if (live.error instanceof Refused && live.error.status === 401)
    return (
      <PairDevice
        paired={() => {
          // Ducky also refused to tell its version until now.
          void update.refresh();
          return live.refetch();
        }}
      />
    );

  const ducky: Ducky = {
    ...snapshots,
    arrived: () => setSpot(undefined),
    away,
    close,
    filter,
    finish: setOverlay,
    finishOn: (entry) => open(entry, setOverlay),
    go,
    notify: notice.notify,
    open: (entry) => open(entry),
    projectTab,
    report: notice.report,
    show,
    showTab,
    showWorktrees,
    spot,
    update,
    worktrees,
    worktreePlace,
  };
  // A restart for an update is expected, and the page shows its progress.
  const failed = live.isError && !update.restarting;
  const loading = live.isPending;
  const errors = noticesFor(data, project).map(([id, reason]) => ({
    name: sources[id],
    reason,
  }));
  const panel = (
    <NeedsYou
      failed={failed}
      isRead={!!live.data}
      needs={needs}
      visit={visit}
    />
  );
  const frame = popup?.className;
  const card = project && projectCards(data).find((c) => c.id === project.id);
  return (
    <DuckyContext.Provider value={ducky}>
      <Busy.Provider value={snapshots.busy}>
        {remote && !update.restarting && live.error instanceof Unreachable && (
          <Offline />
        )}
        <div
          className={
            "shell " +
            (collapsed ? "collapsed " : "") +
            (beside ? "with-rail" : "")
          }
        >
          <Sidebar page={page} unknown={failed || loading} />
          <Header
            failed={failed}
            loading={loading}
            refreshing={
              live.isFetching || detail.isFetching || worktrees.checking
            }
            refresh={() => {
              // The server also sends nothing to GitHub before.
              if (data.github?.level === "reached")
                notice.notify(
                  "The limit of GitHub is reached. " + againAt(data.github),
                );
              void refresh(true);
              void worktrees.refresh();
            }}
            toggleSidebar={() => setCollapsed(!collapsed)}
            needs={{
              count: live.data && needs.count,
              unsure: failed || needs.unsure.length > 0,
              shown: fits ? beside : over,
              covers: !fits,
              toggle() {
                if (!fits) return setOver(true);
                localStorage.setItem("needs", beside ? "hidden" : "shown");
                setBeside(!beside);
              },
            }}
          />
          <main>
            <div className="heading">
              <div className="flex min-w-0 items-center gap-1">
                <h1 className="break-anywhere">{project?.name ?? page}</h1>
                {card && <StarButton card={card} />}
              </div>
              {projectId && (
                <button
                  className="secondary shrink-0"
                  onClick={() => go("Projects")}
                >
                  <ArrowLeft />
                  All projects
                </button>
              )}
              {view.filter && filter.input}
            </div>
            {project && <ProjectChats project={project} covered={!!shown} />}
            {failed && (
              <div className="warning" role="alert">
                Cannot refresh Ducky.{" "}
                {live.data
                  ? "Showing the last snapshot."
                  : "Check your local server."}
                <button onClick={() => live.refetch()}>Retry</button>
              </div>
            )}
            {live.data && <GithubNotice use={data.github} />}
            {live.data && <Age readAt={snapshots.oldest} />}
            {errors.length > 0 && (
              <details className="warning">
                <summary>
                  {errors.map(({ name }) => name).join(", ")} · Source notices
                </summary>
                {errors.map(({ name, reason }) => (
                  <p key={name}>
                    {name} · {reason}
                  </p>
                ))}
              </details>
            )}
            {loading ? (
              <Empty>Reading local sources…</Empty>
            ) : (
              (!failed || live.data) && <view.Content />
            )}
          </main>
          {beside && (
            <div className="rail" role="complementary" aria-label="Needs you">
              {panel}
            </div>
          )}
          <NewNeeds needs={needs} ready={!!live.data && !failed} />
          <div className="notices">
            {/* It could not be used under a dialog. */}
            {!shown && !(over && !fits) && <CleanUpOffer />}
            {notice.text && (
              <div className="toast" role="status">
                {notice.failed ? <TriangleAlert /> : <Check />}
                {notice.text}
              </div>
            )}
          </div>
          <Dialog.Root open={over && !fits} onOpenChange={setOver}>
            <Dialog.Portal>
              <Dialog.Backdrop className="backdrop" />
              <Dialog.Popup
                className="popup drawer needs-drawer"
                aria-label="Needs you"
              >
                <Dialog.Close className="close" aria-label="Close">
                  <X />
                </Dialog.Close>
                {panel}
              </Dialog.Popup>
            </Dialog.Portal>
          </Dialog.Root>
          <Dialog.Root
            open={!!shown}
            onOpenChange={(open) => {
              if (!open) close();
            }}
            // What had the focus before can be gone. The page then finds it a place.
            onOpenChangeComplete={(open) => {
              if (!open) setClosings((n) => n + 1);
            }}
          >
            <Dialog.Portal>
              <Dialog.Backdrop className="backdrop" />
              <Dialog.Popup
                key={overlay?.kind ?? taskId}
                className={
                  "popup " +
                  ((typeof frame === "function"
                    ? frame(shown, ducky)
                    : frame) ?? "")
                }
              >
                <button className="close" aria-label="Close" onClick={close}>
                  <X />
                </button>
                {popup && <popup.Content {...shown} />}
              </Dialog.Popup>
            </Dialog.Portal>
          </Dialog.Root>
        </div>
      </Busy.Provider>
    </DuckyContext.Provider>
  );
}
