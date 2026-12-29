import { useMutation, useQuery } from "@tanstack/react-query";
import {
  shownBugTests,
  type BugTestRequest,
} from "../../shared/schema/bug-tests.ts";
import { client } from "../lib/client.ts";
import { read, send } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { useGone } from "../lib/gone.ts";

const every = 15_000;

// The known bugs of a project and the tests of one of its bots.
export const useBugTests = (project: string, bot: string) =>
  useQuery({
    queryKey: ["bug-tests", project, bot],
    retry: false,
    queryFn: ({ signal }) =>
      read(
        "/api/bug-tests?" + new URLSearchParams({ project, bot }),
        shownBugTests,
        { signal, failure: "Cannot read the known bugs." },
      ),
    // Also while the agents of a stopped test go on.
    refetchInterval: ({ state }) =>
      state.data?.tests.some((t) => t.state.kind === "running" || t.working > 0)
        ? every
        : false,
  });

function noticeOf(request: BugTestRequest) {
  switch (request.type) {
    case "start":
      return "The test started";
    case "stop":
      return "The test stopped";
    case "drop":
      return "Change dropped";
    case "mark":
      return request.real ? "It is a known bug now" : "It is no known bug now";
    case "bug":
      return request.out ? "Bug taken out" : "Bug put back";
  }
}

export type BugTestChange = ReturnType<typeof useBugTestChange>;

// Changes a test or the known bugs. Its place shows `error`.
export function useBugTestChange() {
  const { notify, refresh, report } = useDucky();
  const gone = useGone();
  return useMutation({
    // One after the other, so that a quick second choice is not lost.
    scope: { id: "bug-tests" },
    async mutationFn(request: BugTestRequest) {
      await send("/api/bug-tests", request, "Nothing was changed.");
      await client.refetchQueries({ queryKey: ["bug-tests"] });
    },
    onSuccess: (_, request) => report(noticeOf(request)),
    onError(error) {
      if (gone.current) notify(error.message, true);
    },
    onSettled: () => void refresh(),
  });
}
