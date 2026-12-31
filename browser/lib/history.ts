// What the overview left out, read for what the owner opened.
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { history, type History } from "../../shared/schema/history.ts";
import { read } from "./connection.ts";

export const readHistory = (of: string, signal?: AbortSignal) =>
  read("/api/history?of=" + encodeURIComponent(of), history, { signal });

export const historyQuery = (of?: string) => ({
  queryKey: ["history", of],
  enabled: !!of,
  retry: false,
  // Nothing old shows when it is opened again.
  gcTime: 0,
  queryFn: ({ signal }: { signal: AbortSignal }) => readHistory(of!, signal),
});

// It is read again after each refresh of Ducky, which `startedAt` names. What was read
// stays meanwhile, and also when that read fails.
export function useHistory(of?: string, startedAt?: number) {
  const query = useQuery<History>(historyQuery(of));
  const read = useRef(startedAt);
  useEffect(() => {
    if (read.current === startedAt) return;
    read.current = startedAt;
    if (of) void query.refetch();
  }, [startedAt]);
  return query;
}
