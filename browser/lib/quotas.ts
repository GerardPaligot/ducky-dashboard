import { useMutation, useQuery } from "@tanstack/react-query";
import {
  type QuotaLimit,
  quotas,
  type Quotas,
} from "../../shared/schema/quotas.ts";
import { client } from "./client.ts";
import { read, send } from "./connection.ts";
import { useDucky } from "./ducky.ts";
import { useGone } from "./gone.ts";

const quotasKey = ["quotas"];

// What each account used. Ducky asks the tools at most once a minute.
export const useQuotas = () =>
  useQuery<Quotas>({
    queryKey: quotasKey,
    retry: false,
    refetchInterval: 60_000,
    queryFn: ({ signal }) =>
      read("/api/quotas", quotas, {
        signal,
        failure: "Cannot read what the accounts used.",
      }),
  });

export function useQuotaChange() {
  const { notify, refresh, report } = useDucky();
  const gone = useGone();
  const { mutate, error, isPending, variables } = useMutation({
    // One after the other, so that a quick second choice is not lost.
    scope: { id: "quota" },
    async mutationFn(limit: QuotaLimit) {
      await send("/api/quotas", { limit }, "The limit was not changed.");
      client.setQueryData<Quotas>(quotasKey, (old) => old && { ...old, limit });
    },
    onSuccess: () => report("Limit saved"),
    onError(error) {
      if (gone.current) notify(error.message, true);
    },
    // What waited can go on now.
    onSettled: () => void refresh(),
  });
  // `saving` is the one that is being saved, so that the control shows it at once.
  return { act: mutate, error, saving: isPending ? variables : undefined };
}

// A moment in the time zone of the reader, such as "at 14:20" or "on Tue, Dec 29, 14:20".
export function whenText(date: string, now = new Date()) {
  const at = new Date(date);
  const time = { hour: "numeric", minute: "2-digit" } as const;
  return at.toDateString() === now.toDateString()
    ? "at " + at.toLocaleTimeString([], time)
    : "on " +
        at.toLocaleString([], {
          ...{ weekday: "short", month: "short", day: "numeric" },
          ...time,
        });
}
