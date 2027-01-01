import { useMutation, useQuery } from "@tanstack/react-query";
import { z } from "zod";
import {
  ownHistory,
  ownTrial,
  projectSkills,
  type OwnBotsRequest,
  type OwnHistory,
  type OwnTrial,
  type ProjectSkill,
} from "../../shared/schema/own-bots.ts";
import { startKey } from "../../shared/own-bots.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import {
  botKey,
  isTried,
  type OwnChange,
} from "../../shared/state/own-bots.ts";
import { useClick, useOff } from "../lib/clicking.ts";
import { holding } from "../lib/client.ts";
import { read, sendChange } from "../lib/connection.ts";

const answered = z.object({
  id: z.string().optional(),
  note: z.string().optional(),
});

const noteOf = (body: unknown) => answered.safeParse(body).data?.note;

// What the owner does with one of these bots. Its place shows a failure of `on`.
export function useOwnChange(on: string[], title: string) {
  const act = useClick();
  return {
    off: useOff(on),
    act: (request: OwnChange) =>
      void act({ kind: "ownBot", request, title, on, said: noteOf }),
  };
}

export const useStartChange = (id: string, title: string) =>
  useOwnChange([startKey(id)], title);

export const useBotStart = ({ id, name }: Bot) =>
  useOwnChange([botKey(id)], name);

// The last starts and refusals of a bot. `version` changes with what Ducky knows of it.
export const useOwnHistory = (bot: string, version: string) =>
  useQuery<OwnHistory>({
    queryKey: ["own bot", bot, version],
    retry: false,
    refetchInterval: 15_000,
    placeholderData: (old) => old,
    queryFn: ({ signal }) =>
      read("/api/own-bots?" + new URLSearchParams({ bot }), ownHistory, {
        ...{ signal, failure: "Ducky could not read the starts of this bot." },
      }),
  });

export const useSkills = (project: string, enabled: boolean) =>
  useQuery<ProjectSkill[]>({
    queryKey: ["skills", project],
    ...{ enabled, retry: false, staleTime: 60_000 },
    queryFn: ({ signal }) =>
      read(
        "/api/own-bots/skills?" + new URLSearchParams({ project }),
        projectSkills,
        { signal, failure: "Ducky could not read the skills." },
      ),
  });

type Try = Omit<Extract<OwnBotsRequest, { type: "try" }>, "type">;

// Asks the Chief of Staff about the last days. It starts no bot, so it is no click.
export function useTry() {
  const { data, error, isPending, mutate, variables } = useMutation({
    mutationKey: holding("own bot"),
    async mutationFn(request: Try) {
      const { body } = await sendChange(
        "/api/own-bots",
        { type: "try", ...request },
        "The sentence was not tried.",
      );
      return answered.parse(body);
    },
  });
  const id = data?.id;
  const trial = useQuery<OwnTrial>({
    queryKey: ["own trial", id],
    ...{ enabled: !!id, retry: false },
    refetchInterval: ({ state }) =>
      state.error || isTried(state.data) ? false : 2000,
    queryFn: ({ signal }) =>
      read("/api/own-bots/try?" + new URLSearchParams({ id: id! }), ownTrial, {
        ...{ signal, failure: "Ducky could not read this try." },
      }),
  });
  return {
    // What it is about, to know when the sentence changed since.
    tried: variables,
    ask: mutate,
    note: data?.note,
    failed: (error ?? trial.error)?.message,
    trial: id ? trial.data : undefined,
    works: isPending || (!!id && !trial.error && !isTried(trial.data)),
  };
}
