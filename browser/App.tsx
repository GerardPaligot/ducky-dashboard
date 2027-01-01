import { Unanswered } from "./components/Unanswered.tsx";
import { ReviewsNotice } from "./components/ReviewsNotice.tsx";
import { readHistory } from "./lib/history.ts";
import { type History } from "../shared/schema/history.ts";
import { Dialog } from "@base-ui/react/dialog";
import { Check, SquareKanban, TriangleAlert, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useIsFetching } from "@tanstack/react-query";
import { healthItem, redOf } from "../shared/health.ts";
import { needsDecision } from "../shared/lessons.ts";
import { type WorktreePlace } from "../shared/schema/worktrees.ts";
import { Age } from "./components/Age.tsx";
import { ClickNotices, ClickSpeech } from "./components/ClickNotes.tsx";
import { CleanUpOffer } from "./components/CleanUpOffer.tsx";
import { PointsNotice } from "./components/PointsLeft.tsx";
import { Header } from "./components/Header.tsx";
import { NeedsYou, NewNeeds } from "./components/NeedsYou.tsx";
import { ProjectChats } from "./components/ProjectChat.tsx";
import { Sidebar } from "./components/Sidebar.tsx";
import { StarButton } from "./components/StarButton.tsx";
import { Busy } from "./components/TaskState.tsx";
import { TeamQuestions } from "./components/TeamQuestions.tsx";
import { Empty } from "./components/ui.tsx";
import { useFilter } from "./components/useFilter.tsx";
import { useAway } from "./lib/away.ts";
import { isHeld } from "./lib/client.ts";
import { clicks, onNotice, useClicks } from "./lib/clicking.ts";
import { type Click } from "./lib/clicks.ts";
import { demoMode, Refused, remote, Unreachable } from "./lib/connection.ts";
import { DuckyContext, type Ducky } from "./lib/ducky.ts";
import { closeForm, FormContext, openForm } from "./lib/forms.ts";
import { againAt } from "./lib/points.ts";
import { sources } from "../shared/state/labels.ts";
import { useMedia } from "./lib/media.ts";
import {
  openFromHash,
  pageHash,
  projectRoute,
  worktreeHash,
  worktreeRoute,
  type Overlay,
  type Page,
} from "./lib/navigation.ts";
import { projectHash, type ProjectTab } from "../shared/page-address.ts";
import { type LineId } from "../shared/state/stage-line.ts";
import { needs as needsIn } from "../shared/state/needs.ts";
import { readNamedPull } from "./lib/known.ts";
import { useNotice } from "./lib/notice.ts";
import { ShownContext, type Popup } from "./lib/popup.ts";
import { projectCards } from "../shared/state/projects.ts";
import { type Kept } from "./lib/screen.ts";
import { noticesFor } from "./lib/services.ts";
import { useSnapshots } from "./lib/snapshots.ts";
import { useUpdate } from "./lib/update.ts";
import { type View } from "./lib/view.ts";
import {
  designEntry,
  prEntry,
  projectFor,
  queue,
  runEntry,
  taskEntry,
  type Entry,
} from "../shared/state/work.ts";
import { useWorktrees } from "./lib/worktrees.ts";
import { pages } from "./pages/index.ts";
import { Offline, PairDevice } from "./pages/Pairing.tsx";
import * as dialogs from "./panels/index.ts";

function pageFromHash(): Page {
  const hash = location.hash.split("/")[0];
  // The address of a page that is gone. Old links still use it.
  if (hash === "#local-projects") return "Projects";
  if (hash === "#my-team") return "Teams";
  return pages.find((p) => pageHash(p.name) === hash)?.name ?? "Overview";
}

const taskOf = ({ kind, value }: Entry) =>
  kind === "Task"
    ? value.id
    : ["Workflow", "Design", "Result", "Split", "End"].includes(kind) &&
        "taskId" in value
      ? value.taskId
      : // One that waits needs nobody, and its panel has all its settings.
        kind === "Plan" && value.state.kind !== "waiting"
        ? value.request.taskId
        : undefined;

// What `GET /api/history` is asked for, for the item of a panel.
const historyKey = (entry: Entry) =>
  entry.kind === "Agent"
    ? entry.value.launchId
    : entry.kind === "Task" ||
        entry.kind === "Workflow" ||
        entry.kind === "Design"
      ? entry.value.id
      : entry.kind === "Result"
        ? entry.value.taskId
        : undefined;

export function App() {
  const [page, setPage] = useState(pageFromHash);
  // Only the address holds it, so a reload, a link and Back show the same.
  const [route, setRoute] = useState(projectRoute);
  const { projectId, taskId, tab } = route;
  const [worktreePlace, setWorktreePlace] = useState(worktreeRoute);
  const [overlay, setOverlay] = useState<Overlay>();
  const kept = useRef<Kept>(undefined);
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
  // What the history is read for.
  const opened =
    (overlay?.kind === "inspect" && historyKey(overlay.entry)) || taskId;
  const listsPulls = page === "Pull requests" || page === "Reviews";
  const { live, ...snapshots } = useSnapshots(
    ...([projectId, taskId, opened, listsPulls] as const),
  );
  const { data, detail, project, refresh, tasks } = snapshots;
  const clicked = useClicks();
  const needs = useMemo(() => needsIn(data), [live.data, clicked]);
  const worktrees = useWorktrees(page, notice);
  const update = useUpdate(notice.report);
  // The end of a click, wherever the owner is then.
  useEffect(() => onNotice(notice.tell), []);
  const view: View<Page> = pages.find((p) => p.name === page)!;

  useEffect(() => {
    function back() {
      setPage(pageFromHash());
      setRoute(projectRoute());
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
  function move(hash: string, push: boolean, state: unknown = null) {
    const url = location.pathname + location.search + hash;
    if (push) history.pushState(state, "", url);
    else history.replaceState(state, "", url);
    setRoute(projectRoute());
  }
  function go(next: Page, id?: string, tab?: ProjectTab) {
    show();
    setPage(next);
    setWorktreePlace({});
    setSpot(undefined);
    const { hasAddress }: View<Page> = pages.find((p) => p.name === next)!;
    const hash = id
      ? projectHash(id, { tab })
      : hasAddress
        ? pageHash(next)
        : "";
    // Back returns to the project that the owner leaves.
    move(hash, !!projectId && hash !== location.hash);
    filter.setQuery("");
    document.querySelector("main")?.scrollTo(0, 0);
  }
  function viewTask(id?: string, line?: LineId) {
    if (id === taskId && !line) return;
    // Its tab is the last entry of the history. A second one would need two times Back.
    if (!id && history.state?.overTab) {
      history.back();
      return;
    }
    const push = !!id && !taskId;
    const state = push ? { overTab: true } : history.state;
    move(projectHash(projectId!, { taskId: id, line, tab }), push, state);
  }
  function showTab(next: ProjectTab) {
    const limited = !!(worktreePlace.taskId || worktreePlace.pull);
    if (next === tab && !limited) return;
    // All the worktrees take the place of those of a task or a pull request.
    move(projectHash(projectId!, { tab: next }), next !== tab);
    setWorktreePlace({});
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
  function open(asked: Entry, line?: LineId, place = show) {
    if (asked.kind === "Lesson") {
      const { projectId: home } = asked.value;
      // Only one that waits for the owner has a panel.
      const decides = needsDecision(asked.value);
      if (!decides) go("Projects", home, "workflow");
      else if (home !== projectId) go("Projects", home);
      if (decides) place({ kind: "lesson", projectId: home });
      return;
    }
    if (asked.kind === "Compass") {
      const { projectId: home } = asked.value;
      if (home !== projectId) go("Projects", home);
      place({ kind: "compass", projectId: home });
      return;
    }
    if (asked.kind === "Garden") {
      const { projectId: home, need } = asked.value;
      // Only one that waits for the owner has something to decide.
      const back = data.garden?.cleanups.some((c) => c.projectId === home);
      if (!need && !back) return go("Projects", home, "workflow");
      if (home !== projectId) go("Projects", home);
      place({ kind: "garden", projectId: home });
      return;
    }
    if (asked.kind === "Own") {
      const { botId, projectId: home } = asked.value;
      const own = data.projects?.find((p) => p.id === home);
      if (home !== projectId) go("Projects", home);
      if (own) place({ kind: "bot", project: own, id: botId });
      return;
    }
    // The Overview of its project has the whole list.
    if (asked.kind === "Refused") {
      go("Projects", asked.value.projectId);
      setSpot(asked.value.id);
      return;
    }
    if (asked.kind === "Roadmap") {
      go("Projects", asked.value.projectId, "tasks");
      setSpot(asked.value.id);
      return;
    }
    if (asked.kind === "TeamLesson") {
      const { id, team } = asked.value;
      return place({ kind: "teamLesson", id, team });
    }
    if (asked.kind === "Tool")
      return place({ kind: "missingTool", asked: asked.value });
    if (asked.kind === "Computer")
      return place({ kind: "silentComputer", asked: asked.value });
    // Every page of its projects says it, so the one on screen stays.
    if (asked.kind === "Branch") {
      const { id } = asked.value;
      if (project && healthItem(project.repository) === id) {
        place();
        viewTask();
      } else go("Projects", projectFor(asked, data)?.id);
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
      viewTask(task, line);
    } else place({ kind: "inspect", entry, linked: { line } });
  }

  // A workflow, a design or a plan that needs the owner is shown on its task.
  function onTask(asked: Entry) {
    const id = taskOf(asked);
    const task = id && [...tasks, ...data.tasks].find((t) => t.id === id);
    return task ? taskEntry(task) : asked;
  }
  // Goes to a project from the panel, and Back returns to where the owner was. Without an
  // item, it shows everything that needs the owner there.
  function visit(id?: string, asked?: Entry) {
    // Its dialog has the work of every project.
    const isShared =
      asked && ["Tool", "Computer", "TeamLesson"].includes(asked.kind);
    if (!id || id === projectId || isShared) {
      if (asked) return open(asked);
      setOver(false);
      return showTab("board");
    }
    keepAddress();
    const tab = !asked
      ? "board"
      : asked.kind === "Roadmap"
        ? "tasks"
        : undefined;
    // What follows goes to this address too, so it adds no other entry.
    history.pushState(null, "", projectHash(id, { tab }));
    if (
      ["Roadmap", "Lesson", "Compass", "Garden", "Own", "Refused"].includes(
        asked?.kind ?? "",
      )
    )
      return open(asked!);
    go("Projects", id, tab);
    if (!asked) return;
    if (asked.kind === "Branch") return setSpot(asked.value.id);
    // The lists of the project are not here yet, but the overview knows this.
    const held = data.held?.find((h) => h.projectId === id);
    const own = held?.tasks.find((t) => t.id === taskOf(asked));
    if (!own || own.linkedOnly)
      return show({ kind: "inspect", entry: onTask(asked) });
    move(projectHash(id, { taskId: own.id }), false);
  }

  const shown: Overlay | undefined =
    overlay ?? (taskId ? { kind: "task" } : undefined);
  const popup: Popup<any> | undefined = shown && dialogs[shown.kind];
  // The form of the dialog on screen. While its action runs, the same dialog can open once
  // more, and is then another form.
  const form = useRef<{ base?: string; name?: string }>({});
  const again = useRef<string>(undefined);
  const isUnsure = (name: string) =>
    clicked.some((c) => c.form === name && c.phase === "unsure");
  const base = popup?.form?.(shown);
  if (base !== form.current.base) {
    let name = again.current ?? base;
    while (name && clicked.some((c) => c.form === name && clicks.isBusy(c)))
      name += "+";
    form.current = { base, name };
    if (name) openForm(name, data, isUnsure(name));
  }
  again.current = undefined;
  function tryAgain({ again: own, confirm, form: name, place: button }: Click) {
    const place = own ?? button;
    // A form that starts an agent shows the text itself, so that it keeps what the owner
    // wrote.
    const reads =
      own && "kind" in own && ["launch", "start"].includes(own.kind);
    if (confirm && !reads)
      return show({
        ...{ kind: "outside", taskId: confirm },
        source: place && "entry" in place ? place.entry : undefined,
      });
    if (!place) return;
    if ("hash" in place) {
      show();
      location.hash = place.hash;
      return;
    }
    if (!("kind" in place)) return open(place.entry, place.line);
    const { kind, ...props } = place;
    const { renew }: Popup<any> = dialogs[kind];
    again.current = name;
    show({ kind, ...(renew?.(props, data) ?? props) } as Overlay);
  }
  function close() {
    const { name } = form.current;
    if (name) closeForm(name, isUnsure(name));
    const origin = popup?.origin?.(shown);
    const back = popup?.back?.(shown);
    if (origin) open(origin);
    else if (back) show(back);
    else if (overlay) show();
    else viewTask();
  }

  // What the overview does not hold is read once: a finished workflow or design left it,
  // and a pull request of a project with no work there was never in it.
  async function openFinished(item: string) {
    const pull = await readNamedPull(item, data?.projects).catch(
      () => undefined,
    );
    if (pull) return open(prEntry(pull));
    const [, kind, id] = item.match(/^(Workflow|Design):(.+)$/) ?? [];
    let found: History | undefined;
    try {
      if (id) found = await readHistory(id);
    } catch (error) {
      return notice.notify((error as Error).message, true);
    }
    const run = found?.runs.find((r) => r.id === id);
    const design = found?.designs.find((d) => d.id === id);
    if (kind === "Workflow" && run) open(runEntry(run));
    else if (kind === "Design" && design) open(designEntry(design));
    else notice.notify("This item is no longer open");
  }

  // It starts again once the task is closed.
  useEffect(() => {
    if (!shown) kept.current = undefined;
  }, [!shown]);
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
    else openFinished(wanted.item);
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

  // The lists that a page asks for project by project.
  const listing = useIsFetching({ queryKey: ["pulls"] });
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
    finish: (next) => setOverlay(next ?? popup?.back?.(shown)),
    finishOn: (entry, line) => open(entry, line, setOverlay),
    go,
    notify: notice.notify,
    kept,
    linked: route,
    open: (entry, line) => open(entry, line),
    openNamed: openFinished,
    report: notice.report,
    show,
    showTab,
    showWorktrees,
    spot,
    tab,
    tryAgain,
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
      note={<ReviewsNotice data={data} />}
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
              live.isFetching ||
              detail.isFetching ||
              listing > 0 ||
              worktrees.checking
            }
            refresh={() => {
              // The server also asks this service for nothing before.
              const reached = data.points?.find((p) => p.level === "reached");
              if (reached)
                notice.notify(
                  `The limit of ${reached.service} is reached. ${againAt(reached)}`,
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
                <h1 className="break-anywhere">
                  {project?.name ?? view.title?.(data) ?? page}
                </h1>
                {card && <StarButton card={card} />}
              </div>
              {project && (
                <button
                  className="secondary shrink-0"
                  aria-pressed={tab === "board"}
                  onClick={() => showTab("board")}
                >
                  <SquareKanban />
                  Board
                  {detail.isSuccess && (
                    <code>{queue(snapshots.shown, data).length}</code>
                  )}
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
            {live.data && <PointsNotice all={data.points} />}
            {live.data && (
              <Age readAt={snapshots.oldest} checking={snapshots.checking} />
            )}
            <Unanswered answers={[live.data, detail.data]} />
            {!project && <ReviewsNotice data={data} />}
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
              (!failed || live.data) && (
                <TeamQuestions>
                  <view.Content />
                </TeamQuestions>
              )
            )}
          </main>
          {beside && (
            <div className="rail" role="complementary" aria-label="Needs you">
              {panel}
            </div>
          )}
          {!shown && !(over && !fits) && <ClickSpeech />}
          <NewNeeds needs={needs} ready={!!live.data && !failed} />
          <div className="notices">
            {/* It could not be used under a dialog. */}
            {!shown && !(over && !fits) && <CleanUpOffer />}
            <ClickNotices />
            {notice.text && (
              <div
                className={"toast" + (notice.stays ? " click-notice" : "")}
                role={notice.isSaid ? undefined : "status"}
              >
                {notice.failed ? <TriangleAlert /> : <Check />}
                {notice.stays ? <p>{notice.text}</p> : notice.text}
                {notice.stays && (
                  <button className="secondary" onClick={notice.close}>
                    Close
                  </button>
                )}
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
                <ClickSpeech />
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
                // With `autoFocus`, the focus would not return to what opened the dialog.
                initialFocus={() =>
                  document.querySelector<HTMLElement>(".popup [data-first]") ??
                  true
                }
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
                {shown && <ClickSpeech />}
                {popup && (
                  <FormContext value={form.current.name}>
                    <TeamQuestions>
                      <ShownContext value={shown}>
                        <popup.Content {...shown} />
                      </ShownContext>
                    </TeamQuestions>
                  </FormContext>
                )}
              </Dialog.Popup>
            </Dialog.Portal>
          </Dialog.Root>
        </div>
      </Busy.Provider>
    </DuckyContext.Provider>
  );
}
