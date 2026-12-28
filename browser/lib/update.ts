import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import {
  updateStatus,
  type UpdateStatus,
} from "../../shared/schema/updates.ts";
import { demoMode, read, Refused } from "./connection.ts";

export const short = (commit: string) => commit.slice(0, 7);

const reloaded = "ducky.updated";

// A return to the previous version can wait four times for an answer, 3 minutes each.
const longestRestart = 13 * 60000;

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

// What the owner should know about updates, wherever they are in Ducky.
export function updateLabel(status: Update["status"]) {
  const { offer, run } = status ?? {};
  if (run?.active) return "Updating…";
  if (!offer) return undefined;
  return run?.step === "failed" && run.commit === offer.commit
    ? "Update failed"
    : "Update available";
}

// Follows the version of Ducky, and reloads the page when another one is live.
export function useUpdate(report: (text: string) => void) {
  const first = useRef<string>(undefined);
  const live = useQuery<UpdateStatus | null>({
    queryKey: ["update"],
    retry: false,
    networkMode: "always",
    refetchInterval: ({ state: { data } }) =>
      data?.run?.active ? 1000 : data?.preparing ? 5000 : 60000,
    queryFn: ({ signal }) =>
      read("/api/update", updateStatus.nullable(), { signal }).catch(
        (error) => {
          // A release older than updates went live, and has its own page.
          const older = error instanceof Refused && error.status === 404;
          if (older && first.current && !filling()) reload();
          throw error;
        },
      ),
  });
  const { active, step } = live.data?.run ?? {};
  // The page can miss the last step, because Ducky stops soon after it.
  const restarting =
    !!active &&
    (step === "restart" || live.isError) &&
    Date.now() - live.dataUpdatedAt < longestRestart;
  useEffect(() => {
    if (!live.data) return;
    const { commit } = live.data.live;
    if (sessionStorage.getItem(reloaded)) {
      sessionStorage.removeItem(reloaded);
      report(short(commit) + " is live");
    }
    first.current ??= commit;
    if (first.current === commit || live.data.run?.active) return;
    if (demoMode) {
      // A reload would bring back the first version of the demo.
      first.current = commit;
      report(short(commit) + " is live");
      return;
    }
    if (filling()) return;
    sessionStorage.setItem(reloaded, "1");
    reload();
  }, [live.dataUpdatedAt]);
  return {
    status: live.data,
    // Ducky was asked, and there is no answer to show.
    unread: live.isFetched && live.data === undefined,
    restarting,
    refresh: () => live.refetch(),
  };
}
