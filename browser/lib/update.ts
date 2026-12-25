import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import {
  updateStatus,
  type UpdateRequest,
  type UpdateStatus,
} from "../../shared/schema/updates.ts";
import { save } from "./connection.ts";
import { demoUpdate, simulateUpdate } from "./demo.ts";

export const short = (commit: string) => commit.slice(0, 7);

const reloaded = "ducky.updated";

const longestRestart = 5 * 60000;

// A reload would lose a form that is being filled in.
const filling = () => !!document.querySelector(".project-form");

// This page runs until the new one answers. Another reload would cancel the
// first one, and a slow page would never load.
let reloading = false;
function reload() {
  if (reloading) return;
  reloading = true;
  location.reload();
}

export type Update = ReturnType<typeof useUpdate>;

// Follows the version of Ducky, and reloads the page when another one is live.
export function useUpdate(
  demo: boolean,
  csrf: string | undefined,
  notify: (text: string) => void,
  // A reload would also stop the removal of worktrees.
  removing: boolean,
) {
  const [example, setExample] = useState(demoUpdate);
  const first = useRef<string>(undefined);
  const live = useQuery<UpdateStatus | null>({
    queryKey: ["update"],
    enabled: !demo,
    retry: false,
    networkMode: "always",
    refetchInterval: (query) => (query.state.data?.run?.active ? 1000 : 60000),
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/update", { signal });
      // A release older than updates went live, and has its own page.
      if (response.status === 404 && first.current && !removing && !filling())
        reload();
      if (!response.ok) throw new Error();
      return updateStatus.nullable().parse(await response.json());
    },
  });
  const status = demo ? example : live.data;
  const { active, step } = status?.run ?? {};
  // The page can miss the last step, because Ducky stops soon after it.
  const restarting =
    !!active &&
    (step === "restart" || live.isError) &&
    (demo || Date.now() - live.dataUpdatedAt < longestRestart);
  useEffect(() => {
    if (demo || !live.data) return;
    const { commit } = live.data.live;
    if (sessionStorage.getItem(reloaded)) {
      sessionStorage.removeItem(reloaded);
      notify(short(commit) + " is live");
    }
    first.current ??= commit;
    if (first.current === commit || live.data.run?.active) return;
    if (removing || filling()) return;
    sessionStorage.setItem(reloaded, "1");
    reload();
  }, [live.dataUpdatedAt]);
  const request = useMutation({
    mutationFn: async (wanted: UpdateRequest) => {
      if (!demo) await save("/api/update", csrf, wanted);
      else
        simulateUpdate(example, wanted, (next) => {
          setExample(next);
          if (next.run?.step === "done")
            notify("Demo · " + short(next.live.commit) + " is live");
        });
    },
    onSettled: () => {
      if (!demo) live.refetch();
    },
  });
  return { status, restarting, request };
}
