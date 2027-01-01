import { codeName } from "../../services/index.ts";
import {
  keepPreviousData,
  useIsFetching,
  useMutation,
  useQueries,
  useQuery,
} from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { type LinkedProject } from "../../shared/schema/projects.ts";
import {
  isRemoving,
  worktreeCheck,
  worktreeList,
  worktreeRemoval,
  worktreeRun,
  worktreeSizes,
  type Worktree,
  type WorktreeCheck,
  type WorktreeKeeping,
  type WorktreeList,
  type WorktreePlace,
  type WorktreeReason,
  type WorktreeRemoval,
  type WorktreeRemovals,
  type WorktreeResult,
  type WorktreeRun,
} from "../../shared/schema/worktrees.ts";
import { client } from "./client.ts";
import { clicks, onRemoval, useClick, useClicks } from "./clicking.ts";
import { type ReadTime } from "../components/ReadTimes.tsx";
import { inTurn } from "./each-project.ts";
import { read, Refused, send } from "./connection.ts";
import { worktreeHash, type Page } from "./navigation.ts";
import { type useNotice } from "./notice.ts";

export type Result = Omit<WorktreeResult, "worktree"> & { worktree: Worktree };

type Project = Pick<LinkedProject, "id" | "sourceId">;

// What a merge can leave, once Ducky knows it.
export interface Offer {
  // The pull request, in lowercase.
  url: string;
  name: string;
  // The one whose tab shows them, if the owner merged it there.
  project?: Project;
  ready: Worktree[];
}

export type Worktrees = ReturnType<typeof useWorktrees>;

// The list of every project. The one of a project adds the ID of its checkout.
const queryKey = ["worktrees"];
const sizesKey = ["worktree-sizes"];
const runKey = ["worktree-run"];
const checkKey = ["worktree-check"];

export const plural = (count: number, one: string) =>
  `${count} ${one}${count === 1 ? "" : "s"}`;

// In the order of the page.
export const sections = {
  ready: "Ready to clean",
  look: "Needs a look",
  use: "In use",
};

export type SectionName = keyof typeof sections;

export function sectionOf({ group, kept }: Worktree): SectionName {
  if (group === "missing") return "look";
  if (kept) return "use";
  if (group === "safe") return "ready";
  return group === "risk" || group === "unknown" ? "look" : "use";
}

// The mark of the owner protects files, and a missing folder has none.
export const canSelect = ({ removable, kept, group }: Worktree) =>
  removable && (!kept || group === "missing");

// A worktree of the task or the pull request, or any one without them.
export const belongs = (w: Worktree, { taskId, pull }: WorktreePlace) =>
  (!taskId || !!w.taskIds?.includes(taskId)) &&
  (!pull || !!w.pulls?.includes(pull));

// The ones that nobody needs any more.
export const readyWorktrees = (
  list?: WorktreeList,
  place: WorktreePlace = {},
) =>
  list?.worktrees.filter(
    (w) => sectionOf(w) === "ready" && canSelect(w) && belongs(w, place),
  ) ?? [];

const isFrom =
  ({ sourceId }: Pick<Project, "sourceId">) =>
  ({ sourceIds }: { sourceIds?: string[] }) =>
    !!sourceIds?.includes(sourceId);

// The ready ones of a task or a pull request in this project. Or else all of them, for the
// page Worktrees, because the tab of the project would have none.
export function readyIn(
  list: WorktreeList | undefined,
  place: WorktreePlace,
  project?: Project,
): Pick<Offer, "project" | "ready"> {
  const ready = readyWorktrees(list, place);
  const own = project ? ready.filter(isFrom(project)) : [];
  return own.length ? { project, ready: own } : { ready };
}

const reasons: Record<WorktreeReason, string> = {
  "task-complete": "Task complete",
  "pr-merged": "Pull request merged",
  "pr-closed": "Pull request closed",
  inactive: "No activity for seven days",
  "look-over": "Its look is over",
};

// Such as "2 files are".
export const are = (count: number, one: string) =>
  `${plural(count, one)} ${count === 1 ? "is" : "are"}`;

function riskOf({ alone, files = 0, commits = 0 }: Worktree) {
  const lost = [
    files && are(files, "file") + " not committed",
    commits &&
      are(commits, "commit") +
        " not " +
        (alone ? "in the default branch" : "on " + codeName()),
  ].filter(Boolean);
  const them = files + commits === 1 ? "it" : "them";
  const save = files
    ? alone
      ? "Commit and merge"
      : "Commit and push"
    : alone
      ? "Merge"
      : "Push";
  return `${lost.join(" and ")}. ${save} ${them}, or discard ${them} if you do not need ${them}.`;
}

// Why a worktree is in its section, and what the owner can do about it.
export function reasonOf(w: Worktree): string {
  const { group, kept, note, pr, reason = "inactive" } = w;
  if (kept && group !== "missing")
    return (
      "Kept by you" + (w.files || w.commits ? ". " + (note ?? riskOf(w)) : "")
    );
  if (note) return note;
  switch (group) {
    case "safe":
      return reasons[reason];
    case "risk":
      return riskOf(w);
    case "missing":
      return `Its folder is gone, but Git still lists it. Select it to forget it, or run git worktree repair <new path> if you moved it.`;
    case "unknown":
      return "Ducky could not check everything there. Refresh to try again.";
    case "active":
      return (
        "There was activity in the last seven days." +
        (w.files || w.commits ? " " + riskOf(w) : "")
      );
    case "recent":
      return `Nothing to lose, but used in the last 7 days. Last used on ${new Date(w.activeAt!).toLocaleDateString([], { dateStyle: "medium" })}.`;
    case "reading":
      return "Agents read the whole project here, and the next look uses it again. You can remove it when no agent works there.";
    case "waiting":
      return pr
        ? `Its pull request #${pr.number} is open.`
        : "Its task is still open.";
    case "kept":
      return "Ducky never removes it.";
  }
}

// As the Finder counts.
export function sizeText(bytes: number) {
  const [unit, divisor] =
    bytes >= 1e9 ? ["GB", 1e9] : bytes >= 1e6 ? ["MB", 1e6] : ["KB", 1e3];
  const size = bytes / divisor;
  return `${size < 10 ? Number(size.toFixed(1)) : Math.round(size)} ${unit}`;
}

// The space that a removal freed. A missing folder had none.
function freedText(results: Result[]) {
  const removed = results.filter(
    (r) => r.state === "removed" && r.worktree.group !== "missing",
  );
  const known = removed.flatMap((r) => r.freed ?? []);
  if (!removed.length) return;
  if (!known.length) return "Ducky did not measure the space that it freed.";
  const missed = removed.length - known.length;
  return (
    `About ${sizeText(known.reduce((sum, size) => sum + size, 0))} freed` +
    (missed ? `, without ${plural(missed, "worktree")} not measured.` : ".")
  );
}

// What a cleanup did, in one line.
export function resultText(results: Result[]) {
  const count = (state: Result["state"]) =>
    results.filter((r) => r.state === state).length;
  const unknown = count("unconfirmed");
  return [
    `${plural(count("removed"), "worktree")} removed, ${count("stayed")} stayed` +
      (unknown ? `, ${unknown} not confirmed.` : "."),
    freedText(results),
  ]
    .filter(Boolean)
    .join(" ");
}

// With when the page asked, because a check of every project ends long after that.
type Read = WorktreeList & { askedAt: number };

const changeLists = (next: (rows: Worktree[]) => Worktree[]) =>
  client.setQueriesData<Read>(
    { queryKey },
    (list) => list && { ...list, worktrees: next(list.worktrees) },
  );

// When this page learned that a worktree is gone, and from which run.
const gone = new Map<string, { run: string; at: number }>();

// An answer that the page asked for before that can still have it. After that, the same
// path is a new worktree.
const without = (list: WorktreeList, askedAt: number): WorktreeList => ({
  ...list,
  worktrees: list.worktrees.filter(
    ({ id }) => (gone.get(id)?.at ?? 0) <= askedAt,
  ),
});

// Takes the ones that are newly removed out of every list. Each answer repeats the others.
function follow(run: WorktreeRun | null) {
  // The lists of a page that just opened are not older than its first answer.
  const at = client.getQueryData(runKey) === undefined ? 0 : Date.now();
  for (const { state, worktree } of run?.results ?? []) {
    const { id } = worktree;
    if (state !== "removed" || gone.get(id)?.run === run!.id) continue;
    gone.set(id, { run: run!.id, at });
    if (!at) continue;
    const others = (rows: Worktree[]) => rows.filter((w) => w.id !== id);
    changeLists(others);
    client.setQueryData<Check>(
      checkKey,
      (check) =>
        check?.list && {
          ...check,
          list: { ...check.list, worktrees: others(check.list.worktrees) },
        },
    );
  }
}

// It goes on when the owner opens another page, and the last result stays.
const check = ({ id, sourceId }: Project, enabled: boolean, staleTime = 0) => ({
  queryKey: [...queryKey, sourceId],
  enabled,
  staleTime,
  gcTime: Infinity,
  retry: false,
  networkMode: "always" as const,
  refetchOnWindowFocus: false,
  queryFn: (): Promise<Read> =>
    inTurn(async () => {
      const askedAt = Date.now();
      const path = `/api/projects/${encodeURIComponent(id)}/worktrees`;
      const list = await read(path, worktreeList);
      // Ducky measures the folders of each new list.
      void client.invalidateQueries({ queryKey: sizesKey });
      return { ...without(list, askedAt), askedAt };
    }),
});

export type Checked = {
  data?: WorktreeList;
  error: Error | null;
  isFetching: boolean;
  refetch: () => unknown;
  times?: ReadTime[];
};

// The list takes a while, so a panel accepts one that was just read. It grows as each
// project answers.
export function useWorktreeList(
  // Undefined while the page does not know them yet.
  projects: (Project & { name?: string })[] | undefined,
  enabled: boolean,
  staleTime = 0,
): Checked {
  // Two projects can have the same checkout.
  const asked = [...new Map(projects?.map((p) => [p.sourceId, p])).values()];
  const answers = useQueries({
    queries: asked.map((project) => check(project, enabled, staleTime)),
  });
  const lists = answers.flatMap((a) => a.data ?? []);
  const rows = new Map(
    lists.flatMap((list) => list.worktrees).map((w) => [w.id, w]),
  );
  const errors = new Map(
    lists
      .flatMap((list) => list.errors)
      .map((e) => [e.project + e.reason, e] as const),
  );
  return {
    times: asked.map(({ id, name = "" }, i) => {
      const { data, isError, isFetching } = answers[i];
      return {
        ...{ id, name, failed: isError, waiting: isFetching },
        readAt: data && new Date(data.askedAt).toISOString(),
      };
    }),
    // Without a project, there is nothing to ask and the list is empty.
    data:
      lists.length || (projects && !asked.length)
        ? { worktrees: [...rows.values()], errors: [...errors.values()] }
        : undefined,
    error: answers.find((a) => a.error)?.error ?? null,
    isFetching: answers.some((a) => a.isFetching),
    refetch: () => Promise.all(answers.map((a) => a.refetch())),
  };
}

// The worktrees of one project, without a check of the others.
export const useProjectWorktrees = (project: Project): Checked =>
  useQuery(check(project, true));

// Ducky measures them in the background, so the list does not wait. With `all`, it also
// measures the ones that are not safe.
export const useSizes = (all: boolean, enabled: boolean) =>
  useQuery({
    queryKey: [...sizesKey, all],
    enabled,
    retry: false,
    networkMode: "always",
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      read("/api/worktrees/sizes" + (all ? "?all" : ""), worktreeSizes, {
        signal,
      }),
    refetchInterval: ({ state }) => (state.data?.measuring ? 1500 : false),
  });

type Check = WorktreeCheck & {
  // When the page asked for the first answer that had this list. 0 while the first
  // check runs.
  since: number;
};

// What Ducky knows without a wait.
const useCheck = (enabled: boolean) =>
  useQuery<Check>({
    queryKey: checkKey,
    enabled,
    retry: false,
    networkMode: "always",
    refetchInterval: ({ state: { data } }) =>
      data?.checking || data?.sizes.measuring ? 2500 : false,
    queryFn: async ({ signal }) => {
      const asked = Date.now();
      const check = await read("/api/worktrees/check", worktreeCheck, {
        signal,
      });
      // The list stays the earlier one until the check ends.
      const since = check.checking
        ? (client.getQueryData<Check>(checkKey)?.since ?? 0)
        : asked;
      const list = check.list && without(check.list, asked);
      return { ...check, list, since };
    },
  });

// What the owner selected there, until Ducky took it.
export const removalForm = (place: WorktreePlace) =>
  "worktrees:" + worktreeHash(place);

const samePlace = (a: WorktreePlace, b: WorktreePlace) =>
  a.projectId === b.projectId && a.taskId === b.taskId && a.pull === b.pull;

export type Removal = {
  worktrees: Worktree[];
  place: WorktreePlace;
  // The IDs of the list on screen, so that each result stays where its row was.
  order: string[];
  // The ID of the run that the page knew at the click.
  before?: string;
};

// Another page, or this one before a reload, only sent this much.
const rowOf = (worktree: WorktreeRemoval): Worktree => ({
  ...worktree,
  ...{ main: false, kept: false, removable: false },
  ...{ sourceIds: [], agents: [] },
});

const readRun = async (signal?: AbortSignal) => {
  const run = await read("/api/worktrees/run", worktreeRun.nullable(), {
    signal,
  });
  follow(run);
  return run;
};

export const removalBody = ({
  place,
  worktrees,
}: Removal): WorktreeRemovals => ({
  place,
  worktrees: worktrees.map((w) => worktreeRemoval.strip().parse(w)),
});

const isRunOf = (
  { place, worktrees }: Removal,
  run: WorktreeRun | null | undefined,
) =>
  !!run &&
  samePlace(run.place, place) &&
  run.results.length === worktrees.length &&
  run.results.every(({ worktree }, i) => worktree.id === worktrees[i].id);

// Shows the run that Ducky started, from its answer or from a new read. `true` when only the
// read says that it started.
export async function ownRemoval(
  removal: Removal,
  body?: unknown,
): Promise<void | true> {
  // An answer from before the removal must not replace this one.
  await client.cancelQueries({ queryKey: runKey });
  if (body) {
    client.setQueryData(runKey, worktreeRun.parse(body));
    return;
  }
  await client.refetchQueries({ queryKey: runKey }, { throwOnError: true });
  const run = client.getQueryData<WorktreeRun | null>(runKey);
  if (run?.id !== removal.before && isRunOf(removal, run)) return true;
}

// Lives with the app, so every page knows the removal that runs and the offers.
export function useWorktrees(
  page: Page,
  { notify, report }: Pick<ReturnType<typeof useNotice>, "notify" | "report">,
) {
  const act = useClick();
  // The worktrees whose mark is being saved.
  const [saving, setSaving] = useState<string[]>([]);
  // The merges whose worktrees were not removed yet.
  const [merges, setMerges] = useState<
    (Pick<Offer, "url" | "name"> & { at: number; project?: Project })[]
  >([]);
  // The run that this page saw at work.
  const watched = useRef<string>(undefined);
  const { data: known } = useCheck(page === "Overview" || merges.length > 0);
  const { data: run } = useQuery<WorktreeRun | null>({
    queryKey: runKey,
    retry: false,
    networkMode: "always",
    refetchInterval: ({ state }) => (isRemoving(state.data) ? 1000 : 15000),
    queryFn: ({ signal }) => readRun(signal),
  });
  useEffect(() => {
    const last = watched.current;
    watched.current = run && isRemoving(run) ? run.id : undefined;
    if (!last || last === watched.current) return;
    // Another device can dismiss the result before this page reads it.
    if (run?.id === last) {
      const removed = run.results.filter(({ state }) => state === "removed");
      report(
        `${removed.length} of ${plural(run.results.length, "worktree")} removed`,
      );
    }
    // The ones that stayed can be in another section now.
    void client.invalidateQueries({ queryKey });
    void client.invalidateQueries({ queryKey: checkKey });
  }, [run]);

  const drop = (url: string) =>
    setMerges((old) => old.filter((m) => m.url !== url));
  const sent = useClicks().find((c) => c.kind === "removal" && clicks.isBusy(c))
    ?.request as Removal | undefined;
  // The last one that this page sent. Its rows have more than what Ducky keeps.
  const asked = useRef<Removal>(undefined);
  // Undefined when another page started it.
  const own =
    asked.current && isRunOf(asked.current, run) ? asked.current : undefined;
  const last: { place: WorktreePlace; results: Result[] } | undefined = sent
    ? {
        place: sent.place,
        results: sent.worktrees.map((worktree, i) => ({
          worktree,
          state: i ? "waiting" : "removing",
        })),
      }
    : run
      ? {
          place: run.place,
          results: run.results.map((result) => ({
            ...result,
            worktree:
              own?.worktrees.find((w) => w.id === result.worktree.id) ??
              rowOf(result.worktree),
          })),
        }
      : undefined;
  const removing = !!sent || isRemoving(run);

  // Shows the steps at once. False when a removal already runs.
  function remove(removal: Omit<Removal, "before">) {
    const { place, worktrees } = removal;
    const request = { ...removal, before: run?.id };
    const accepted = act({
      ...{ kind: "removal", request, on: onRemoval(place) },
      title: plural(worktrees.length, "worktree"),
      again: { hash: worktreeHash(place) },
      form: removalForm(place),
      said() {
        if (place.pull) drop(place.pull);
      },
    });
    if (accepted) asked.current = request;
    return accepted;
  }

  const dismissal = useMutation({
    networkMode: "always",
    mutationFn: ({ id }: { id: string; quiet?: boolean }) =>
      send("/api/worktrees/dismiss", { id }),
    onError(error, { quiet }) {
      if (!quiet)
        notify(
          error instanceof Refused
            ? error.message
            : "Ducky did not answer. Try again.",
          true,
        );
    },
    onSettled: () => client.invalidateQueries({ queryKey: runKey }),
  });
  // For a result that the owner read and left. If Ducky does not answer, it comes back.
  function forget() {
    const { variables, isError } = dismissal;
    if (!run || (variables?.id === run.id && !isError)) return;
    dismissal.mutate({ id: run.id, quiet: true });
    // An answer from before must not bring it back.
    void client.cancelQueries({ queryKey: runKey });
    client.setQueryData(runKey, null);
  }

  // Says if Ducky saved the mark.
  async function keep({ id }: Worktree, kept: boolean) {
    setSaving((old) => [...old, id]);
    try {
      const wanted: WorktreeKeeping = { id, kept };
      await send("/api/worktrees/keep", wanted);
      // A check that began before can still have the last mark.
      const running = client
        .getQueryCache()
        .findAll({ queryKey, fetchStatus: "fetching" });
      await client.cancelQueries({ queryKey });
      changeLists((rows) =>
        rows.map((w) => (w.id === id ? { ...w, kept } : w)),
      );
      void client.refetchQueries({ predicate: (q) => running.includes(q) });
      void client.invalidateQueries({ queryKey: checkKey });
      return true;
    } catch (error) {
      notify(
        error instanceof Refused
          ? error.message
          : "Ducky did not answer. Refresh to see if it is kept.",
        true,
      );
      return false;
    } finally {
      setSaving((old) => old.filter((other) => other !== id));
    }
  }

  const offers = merges.flatMap(({ url, name, at, project }): Offer[] => {
    // What Ducky knew before the merge says nothing about it.
    if (!known?.list || known.since < at) return [];
    const found = readyIn(known.list, { pull: url }, project);
    return found.ready.length ? [{ url, name, ...found }] : [];
  });
  const checks = { queryKey, type: "active" } as const;
  return {
    checking: useIsFetching(checks) > 0,
    // Checks again the list on screen, if there is one.
    refresh: () => client.refetchQueries(checks),
    at(place: WorktreePlace) {
      const here = last && samePlace(last.place, place);
      return {
        results: here ? last.results : [],
        order: (here && (sent ?? own)?.order) || [],
        running: !!here && removing,
        dismiss: () => run && dismissal.mutate({ id: run.id }),
        forget,
      };
    },
    removing,
    // Where the last removal was started. It can still run.
    from: last?.place,
    remove,
    keep,
    saving,
    // The last list that Ducky checked by itself.
    check: known,
    // The page Worktrees, or the tab of the project, then shows that list at once, and
    // checks again.
    preload(project?: Project) {
      if (!known?.list) return;
      const { list, since } = known;
      const sourceIds = project
        ? [project.sourceId]
        : new Set(list.worktrees.flatMap((w) => w.sourceIds));
      for (const sourceId of sourceIds) {
        const isOwn = isFrom({ sourceId });
        // A later read of the project stays.
        client.setQueryData<Read>([...queryKey, sourceId], (old) =>
          old && old.askedAt >= since
            ? old
            : {
                worktrees: list.worktrees.filter(isOwn),
                errors: list.errors.filter(isOwn),
                askedAt: since,
              },
        );
      }
    },
    // One at a time.
    offer: offers.at(0),
    drop,
    // With the project where the owner merged it, if it is its own.
    merged(address: string, name: string, project?: Project) {
      const url = address.toLowerCase();
      setMerges((old) => [
        ...old.filter((m) => m.url !== url),
        { url, name, project, at: Date.now() },
      ]);
      void client.invalidateQueries({ queryKey: checkKey });
    },
  };
}
