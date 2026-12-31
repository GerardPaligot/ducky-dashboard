import { linksTask } from "../../../shared/links.ts";
import { mergeRefusal } from "../../../shared/merge.ts";
import {
  type MergeMethod,
  type MergeOffer,
  type MergeRequest,
} from "../../../shared/schema/merges.ts";
import { type PR } from "../../../shared/schema/pulls.ts";
import { pausedReason } from "../../../shared/services.ts";
import { tasksOf } from "../../../services/index.ts";
import { below } from "../../../shared/stacks.ts";
import { notes } from "../data/basics.ts";
import { Refusal, type Call, type Route } from "../route.ts";
import { afterRun } from "../runs.ts";
import { change, read } from "../state.ts";
import { afterRepair } from "./health.ts";
import { afterMerge } from "./plans.ts";
import { follow } from "./roadmaps.ts";
import { followSplits } from "./splits.ts";
import { checkAfter } from "./worktrees.ts";

// Whether a pull request is in the notes, whose repository has its own rules.
const inNotes = (url: string) => url.includes("/" + notes + "/");

// The merge that shows a slow answer, and the one that shows a refusal, once.
const slow = { is: (pr: PR) => inNotes(pr.url) && pr.number === 17, ms: 3000 };
const refusedOnce = {
  is: (pr: PR) => pr.url.endsWith("/songs/pull/71"),
  done: false,
};

const changedPull =
  "This pull request changed. Nothing was merged. Check it again.";

// The last method of each repository.
const remembered = new Map<boolean, MergeMethod>();

function offerOf(url: string | null): MergeOffer {
  const { prs, tasks } = read();
  const pr = prs.find((p) => p.url === url);
  if (!pr) throw new Refusal(409, "This pull request is not open.");
  const reason = mergeRefusal(pr, below(pr, prs));
  if (reason) throw new Refusal(409, reason + ". Nothing was merged.");
  const own = inNotes(pr.url);
  return {
    url: pr.url,
    number: pr.number,
    title: pr.title,
    head: pr.headRefOid!,
    base: pr.baseRefName!,
    commits: 2,
    files: 5,
    closes: tasks
      .filter(
        (t) => !t.completed && tasksOf(t.id).closedByMerge && linksTask(pr, t),
      )
      .map(({ id, title }) => ({ id, title })),
    unresolved: pr.unresolved,
    methods: own ? ["squash"] : ["merge", "squash", "rebase"],
    preferred: remembered.get(own) ?? (own ? "squash" : "merge"),
    deletesBranch: !own,
  };
}

// Merges a pull request, for the owner or after the answer of a final check.
export function mergePull(url: string, by: "ducky" | "you") {
  const { closes } = offerOf(url);
  const pr = read().prs.find((p) => p.url === url)!;
  const closed = closes.map(({ id }) => id);
  change((old) =>
    followSplits(
      follow(
        afterMerge(
          {
            ...afterRun(old, url, by),
            prs: old.prs.filter((p) => p.url !== url),
            tasks: old.tasks.map((t) =>
              closed.includes(t.id) ? { ...t, completed: true } : t,
            ),
          },
          url,
          closed,
        ),
      ),
    ),
  );
  checkAfter(url);
  afterRepair(pr);
}

function checkPaused(projectId?: string | null) {
  const project = read().projects!.find((p) => p.id === projectId);
  const reason = project && pausedReason(project, "code");
  if (reason) throw new Refusal(409, reason + " Nothing was merged.");
}

export const merge: Route[] = [
  {
    method: "GET",
    path: "/api/merge",
    answer({ query }) {
      checkPaused(query.get("project"));
      return offerOf(query.get("url"));
    },
  },
  {
    method: "POST",
    path: "/api/merge",
    async answer({
      value: { url, head, base, method, projectId },
    }: Call<MergeRequest>) {
      checkPaused(projectId);
      const offer = offerOf(url);
      const pr = read().prs.find((p) => p.url === url)!;
      // Somebody pushed a commit after the owner looked.
      if (refusedOnce.is(pr) && !refusedOnce.done) {
        refusedOnce.done = true;
        change((old) => ({
          ...old,
          prs: old.prs.map((p) =>
            p.url === url ? { ...p, headRefOid: "7".repeat(40) } : p,
          ),
        }));
        throw new Refusal(409, changedPull);
      }
      if (head !== offer.head || base !== offer.base)
        throw new Refusal(409, changedPull);
      if (!offer.methods.includes(method))
        throw new Refusal(
          409,
          "The repository does not allow this method. Nothing was merged.",
        );
      if (slow.is(pr)) await new Promise((next) => setTimeout(next, slow.ms));
      remembered.set(inNotes(url), method);
      mergePull(url, "you");
    },
  },
];
