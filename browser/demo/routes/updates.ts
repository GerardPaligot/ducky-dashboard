import {
  type Progress,
  type UpdateRequest,
  type UpdateStatus,
} from "../../../shared/schema/updates.ts";
import { ago, commitId, days, pullUrl } from "../data/basics.ts";
import { type Call, type Route } from "../route.ts";
import { changed } from "../state.ts";

let status: UpdateStatus = {
  live: { commit: commitId("1a2b3c4"), date: days(3) },
  previous: { commit: commitId("9f8e7d6"), date: days(6) },
  offer: {
    commit: commitId("5d6e7f8"),
    date: ago(90),
    changes: [
      { title: "feat: show if a task is ready", url: pullUrl(8501) },
      { title: "fix: keep the filter after a refresh", url: pullUrl(8502) },
    ],
    gateway: false,
  },
  sending: 0,
};

const steps = ["download", "install", "check", "restart"] as const;

function show(next: UpdateStatus) {
  status = next;
  changed();
}

function begin({ type, commit }: UpdateRequest) {
  const { live, previous, offer } = status;
  const run = (step: Progress["step"], active: boolean) => ({
    commit,
    step,
    at: new Date().toISOString(),
    active,
  });
  // A rollback has nothing to download or build.
  const wanted = type === "update" ? steps : steps.slice(-1);
  for (const [i, step] of wanted.entries())
    setTimeout(() => show({ live, run: run(step, true), sending: 0 }), i * 900);
  setTimeout(
    () =>
      show({
        live: { commit, date: (type === "update" ? offer : previous)?.date },
        previous: live,
        offer: type === "update" ? undefined : offer,
        run: run("done", false),
        sending: 0,
      }),
    wanted.length * 900,
  );
}

export const updates: Route[] = [
  { method: "GET", path: "/api/update", answer: () => status },
  {
    method: "POST",
    path: "/api/update",
    answer: ({ value }: Call<UpdateRequest>) => begin(value),
  },
];
