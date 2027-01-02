import { useQuery } from "@tanstack/react-query";
import { quotas, type Quotas } from "../../shared/schema/quotas.ts";
import { read } from "./connection.ts";

// What each account used. Ducky asks the tools at most once a minute.
export const useQuotas = () =>
  useQuery<Quotas>({
    queryKey: ["quotas"],
    retry: false,
    refetchInterval: 60_000,
    queryFn: ({ signal }) =>
      read("/api/quotas", quotas, {
        signal,
        failure: "Cannot read what the accounts used.",
      }),
  });
