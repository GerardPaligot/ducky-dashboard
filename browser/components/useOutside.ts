import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import {
  outsideText,
  type ConfirmRequest,
} from "../../shared/schema/outside.ts";
import { client, holding, isHeld } from "../lib/client.ts";
import { clicks, useFailed } from "../lib/clicking.ts";
import { read, send } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { useForm } from "../lib/forms.ts";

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
    onSuccess(_, { taskId }) {
      clicks.confirmed(taskId);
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

// The text to read in the place of a form: the one that the owner asked for, or the one that
// the refused start of this form waits for.
export function useReading(leave: () => void) {
  const waits = useFailed({ form: useForm() })?.confirm;
  const [asked, setAsked] = useState("");
  function read(taskId: string) {
    setAsked(taskId);
    leave();
  }
  // Only when the form opens again, so that the owner can go back to it.
  useEffect(() => {
    if (waits) read(waits);
  }, []);
  return { asked, read };
}
