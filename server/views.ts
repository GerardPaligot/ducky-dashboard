// The two answers that Ducky refreshes: the tasks at work, and one open project.
import { hasCode } from "../shared/tasks.ts";
import { type LinkedProject } from "../shared/schema/projects.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { type createAftermath } from "./aftermath.ts";
import { tasksAtWork } from "./at-work.ts";
import { fillLists } from "./lists.ts";
import { openNews } from "./open-news.ts";
import { type createCosts } from "./costs.ts";
import { type Catalog, type Scoped } from "./orchestrators/index.ts";
import { keepPages, pageText } from "./pages.ts";
import { projectAnswer } from "./project-answer.ts";
import { createRefreshLog } from "./refresh-log.ts";
import { type Click } from "./refreshes.ts";
import { share, type Changes } from "./refresh.ts";
import { refreshes, why } from "./refreshes.ts";
import { type Answer } from "./route.ts";
import { type Services } from "./services.ts";
import { type createSnapshots } from "./snapshots.ts";
import { waits } from "./sources/cache.ts";
import { type Stores } from "./storage/index.ts";
import { touching, type Touch } from "./touched.ts";

type Found = Answer | { catalog: Catalog; project: LinkedProject };

export function createViews({
  services,
  stores,
  changes,
  snapshots,
  aftermathEngine,
  costEngine,
  catalogs,
  catalogAfter,
  workScope,
  viewProject,
  projectScope,
  keptView,
  lastView,
}: {
  services: Services;
  stores: Stores;
  changes: Changes;
  snapshots: ReturnType<typeof createSnapshots>;
  aftermathEngine: ReturnType<typeof createAftermath>;
  costEngine: Pick<ReturnType<typeof createCosts>, "link">;
  // One for the answers about the tasks at work that are built at the same time.
  catalogs: { next: () => Promise<Catalog> };
  catalogAfter: (touch: Touch) => Promise<Catalog>;
  workScope: Scoped;
  viewProject: (id: string, listed?: Promise<Catalog>) => Promise<Found>;
  projectScope: (id: string) => Scoped;
  keptView: (
    again: ((root: string) => boolean) | undefined,
    scope: Scoped,
  ) => Promise<Catalog>;
  lastView: () => Catalog | undefined;
}) {
  const { projects } = stores;
  // The first full refresh after a start waits for every source, so that what was
  // saved is not replaced by a page without its lists.
  let refreshed = false;
  // A click on Refresh never waits without an end.
  const waiting = <T>(
    { touch, click }: { touch?: Touch; click?: Click },
    build: () => Promise<T>,
  ) =>
    waits.run(
      { touched: !!touch, unhurried: !refreshed && !touch && !click },
      build,
    );
  const slowness = createRefreshLog((line) => services.failures?.note(line));
  const pages = keepPages(stores.pages, () => projects.list());
  fillLists(stores, pages.saved("overview")?.value);
  // The repositories of the projects whose page is open.
  const openRepositories = () =>
    projects
      .list()
      .flatMap((p) =>
        views.get(p.id)?.openSince() !== undefined && hasCode(p)
          ? [p.repository]
          : [],
      );
  const work = share(
    (touch, click) =>
      waiting({ touch, click }, () =>
        why.run({ kind: "refresh", name: "work", ...click }, async () => {
          const make = async () => {
            const catalog = await (touch
              ? catalogAfter(touch)
              : catalogs.next());
            return snapshots.build(catalog, {
              kind: "work",
              work: tasksAtWork(stores, catalog.agents),
              open: openRepositories(),
            });
          };
          // Only a full refresh says how slow Ducky is.
          const built = await (touch ? make() : slowness.refresh(make));
          if (!touch) refreshed = true;
          return built;
        }),
      ),
    changes,
    {
      kept: services.shared,
      text: pageText,
      saved: () => pages.saved("overview"),
      refreshed: (json) => pages.refreshed("overview", json),
    },
  );
  const views = new Map<string, ReturnType<typeof share<Snapshot | Answer>>>();
  // What the page of a project shows.
  function projectView(id: string) {
    let view = views.get(id);
    if (!view) {
      // Anyone can ask for an address that has no project.
      const known = projects.list().some((p) => p.id === id);
      view = share<Snapshot | Answer>(
        (touch, click) =>
          waiting({ touch, click }, () =>
            why.run(
              { kind: "refresh", name: "project", projectId: id, ...click },
              async () => {
                // Nothing outside Ducky changed, or only some projects did.
                const listed =
                  touch && touch.kind !== "everything"
                    ? touch.kind === "ducky" && lastView()
                      ? Promise.resolve(lastView()!)
                      : keptView(undefined, projectScope(id))
                    : undefined;
                const found = await viewProject(id, listed);
                if ("status" in found) return found;
                const { project, catalog } = found;
                const [whole, page] = await Promise.all([
                  snapshots.build(catalog, { kind: "project", project }),
                  snapshots.projectSnapshot(project, catalog, true),
                ]);
                const answer = projectAnswer(whole, page);
                costEngine.link(answer);
                // In the background, as after a refresh of the tasks at work.
                if (services.limits.level() !== "reserve")
                  void aftermathEngine.follow(answer);
                return answer;
              },
            ),
          ),
        changes,
        {
          every: refreshes.project.withPage,
          kept: services.shared && known,
          lasts: (value) => !("status" in value),
          concerns: touching(id),
          text: (value) => ("status" in value ? "" : pageText(value)),
          saved: () => (known ? pages.saved(id) : undefined),
          refreshed: (json) => pages.refreshed(id, json),
        },
      );
      if (known) views.set(id, view);
    }
    return view;
  }
  return {
    work,
    projectView,
    // What the projects whose page is open say that is news.
    openNews: () =>
      openNews(
        [...views].flatMap(([projectId, view]) => {
          const since = view.openSince();
          const answer = view.peek();
          return since !== undefined && answer && !("status" in answer)
            ? [{ projectId, since, answer }]
            : [];
        }),
      ),
    close() {
      for (const view of [work, ...views.values()]) view.close();
      pages.flush();
    },
  };
}
