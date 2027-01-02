import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import {
  promptsAnswer,
  type PromptsRequest,
} from "../../shared/schema/prompts.ts";
import { type PromptCall, type Written } from "../../shared/write-prompts.ts";
import { sendChange } from "./connection.ts";

// How long the owner stops before the page asks.
const pause = 300;

// An agent, a task or a bot can change while a form is open.
const again = 15_000;

async function readPrompts(asked: string, signal: AbortSignal) {
  const { body } = await sendChange(
    "/api/prompts",
    JSON.parse(asked),
    "Ducky could not write the prompts.",
    signal,
  );
  // The click sends the request as it came, and the service checks it again.
  return promptsAnswer.parse(body) as Written;
}

// The prompts of what the owner chose, as the service writes them. `call` is what the click
// sends, only while the answer fits the choices. Without `asked`, nothing can start yet.
export function usePrompts<Kind extends PromptCall["kind"]>(
  asked: PromptsRequest | false | undefined,
) {
  const now = !asked ? undefined : JSON.stringify(asked);
  const [settled, settle] = useState(now);
  useEffect(() => {
    if (now === settled) return;
    const timer = setTimeout(() => settle(now), pause);
    return () => clearTimeout(timer);
  }, [now, settled]);
  const answer = useQuery({
    enabled: !!settled,
    queryKey: ["prompts", settled],
    ...{ gcTime: 0, staleTime: Infinity, retry: false },
    refetchOnWindowFocus: false,
    refetchInterval: again,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) => readPrompts(settled!, signal),
  });
  const { data, error, isFetching, isPlaceholderData, refetch } = answer;
  const fits = !!now && now === settled && !isPlaceholderData && !error;
  const problem = now === settled && !isFetching ? error?.message : undefined;
  return {
    prompts: now ? (data?.prompts ?? []) : [],
    call: fits
      ? (data?.call as Extract<PromptCall, { kind: Kind }> | undefined)
      : undefined,
    // Why there are none.
    problem,
    // The ones of these choices are on their way.
    waits: !!now && !problem && !(fits && data),
    ...{ isFetching, refetch: () => void refetch() },
  };
}

export type Asking = ReturnType<typeof usePrompts>;
