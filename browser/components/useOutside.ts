import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import {
  outsideText,
  type ConfirmRequest,
} from "../../shared/schema/outside.ts";
import { client, holding, isHeld } from "../lib/client.ts";
import { read, Refused, send } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";

export const useOutsideText = (taskId: string) =>
  useQuery({
    queryKey: ["outside", taskId],
    queryFn: ({ signal }) =>
      read("/api/outside?task=" + encodeURIComponent(taskId), outsideText, {
        signal,
      }),
    // Always the text of now. It must not change while the owner reads it.
    ...{ gcTime: 0, retry: false, staleTime: Infinity },
    ...{ refetchOnReconnect: false, refetchOnWindowFocus: false },
  });

export function useConfirmation({ done }: { done: () => void }) {
  const { refresh, report } = useDucky();
  const { mutate, error, isPending } = useMutation({
    mutationKey: holding("outside"),
    async mutationFn(request: ConfirmRequest) {
      await send("/api/outside", request, "The text was not confirmed.");
      // The form that waits for it reads what is confirmed from there.
      await refresh();
    },
    onSuccess() {
      done();
      report("Text confirmed");
    },
    // It can have another text now.
    onError: (_, { taskId }) =>
      client.invalidateQueries({ queryKey: ["outside", taskId] }),
  });
  return {
    busy: isPending,
    error,
    confirm(request: ConfirmRequest) {
      if (!isHeld("outside")) mutate(request);
    },
  };
}

// Calls back when Ducky refused a start until the owner confirms the text of a task.
export function useAskedText(ask: (taskId: string) => void) {
  const latest = useRef(ask);
  latest.current = ask;
  useEffect(
    () =>
      client.getMutationCache().subscribe((event) => {
        if (event.type !== "updated" || event.action.type !== "error") return;
        const { error } = event.action;
        if (error instanceof Refused && error.confirm)
          latest.current(error.confirm);
      }),
    [],
  );
}

// The text to read in the place of a form: the one that the owner asked for, or the one that
// a refused start waits for.
export function useReading(leave: () => void) {
  const [asked, setAsked] = useState("");
  function read(taskId: string) {
    setAsked(taskId);
    leave();
  }
  useAskedText(read);
  return { asked, read };
}
