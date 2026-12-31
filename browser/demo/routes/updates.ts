import {
  sameRepository,
  type Progress,
  type RepositoryRequest,
  type UpdateRequest,
  type UpdateStatus,
} from "../../../shared/schema/updates.ts";
import { ago, commitId, days, pullUrl } from "../data/basics.ts";
import { type Call, type Route } from "../route.ts";
import { changed } from "../state.ts";

const own = "example/ducky";

let status: UpdateStatus = {
  repository: own,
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
    ready: true,
  },
  command: { path: "~/.local/bin/ducky" },
  sending: 0,
};

function show(next: UpdateStatus) {
  status = next;
  changed();
}

// The demo knows no other repository, so its offer stays the same.
function follow(wanted: string | null) {
  const repository = wanted ?? own;
  const other = !sameRepository(repository, own) || undefined;
  show({ ...status, repository, other });
}

function begin({ type, commit }: UpdateRequest) {
  const { command, live, previous, offer, repository } = status;
  const run = (step: Progress["step"], active: boolean) => ({
    commit,
    step,
    at: new Date().toISOString(),
    active,
  });
  // Both versions are complete, so only the restart is left.
  show({
    ...{ command, live, repository },
    run: run("restart", true),
    sending: 0,
  });
  setTimeout(
    () =>
      show({
        command,
        repository,
        live: { commit, date: (type === "update" ? offer : previous)?.date },
        previous: live,
        offer: type === "update" ? undefined : offer,
        run: run("done", false),
        sending: 0,
      }),
    3000,
  );
}

export const updates: Route[] = [
  { method: "GET", path: "/api/update", answer: () => status },
  {
    method: "POST",
    path: "/api/update",
    answer: ({ value }: Call<UpdateRequest>) => begin(value),
  },
  {
    method: "POST",
    path: "/api/update/repository",
    answer: ({ value }: Call<RepositoryRequest>) => follow(value.repository),
  },
];
