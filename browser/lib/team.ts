import { repositoryList } from "../../shared/tasks.ts";
import { useMutation } from "@tanstack/react-query";
import { createContext, useContext, useState } from "react";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import {
  isTeamId,
  teamAnswer,
  type NamedTeam,
  type TeamAnswer,
  type TeamEdit,
  type TeamRequest,
} from "../../shared/schema/team.ts";
import { withServices } from "../../shared/services.ts";
import { holding } from "./client.ts";
import { demoMode, Refused, send, Unreachable } from "./connection.ts";
import { useDucky } from "./ducky.ts";
import { questionOf, type Question } from "./effects.ts";
import { useGone } from "./gone.ts";
import { replaceSnapshot } from "./replace.ts";

// A team, for the parts of the page that show the bots of a project. No agent starts
// there, so it needs no repository.
export const teamProject = ({
  id,
  name,
}: Pick<NamedTeam, "id" | "name">): DuckyProject =>
  withServices({
    ...{ id, sourceId: id, workspaceId: id },
    ...{ name, workspaceName: name, repository: "" },
    // Its Assistants can have the right to create issues.
    tasks: repositoryList().source,
  });

// The page makes the ID, so the same request twice makes one team.
export const newTeamId = () => `team-${crypto.randomUUID()}` as const;

// The ID of the copy of each bot, chosen once, so that asking again makes no second one.
export function useNewIds() {
  const [ids] = useState(() => new Map<string, string>());
  return (bot: string) => {
    if (!ids.has(bot)) ids.set(bot, crypto.randomUUID());
    return ids.get(bot)!;
  };
}

export const isTeam = ({ sourceId }: Pick<DuckyProject, "sourceId">) =>
  isTeamId(sourceId);

export type Confirm = Extract<TeamAnswer, { confirm: unknown }>["confirm"];

// Nothing changed yet when it gives back what to confirm.
export async function sendTeam(
  request: TeamRequest,
): Promise<Confirm | undefined> {
  const body = await send(
    "change-team",
    request,
    "Nothing was changed. Try again.",
  ).catch((error) => {
    throw error instanceof Refused || error instanceof Unreachable
      ? error
      : new Error(
          "Ducky did not answer. Try again. It never makes the same change twice.",
        );
  });
  // The projects of the demo have names for IDs, which the schemas refuse.
  const answer: TeamAnswer = demoMode ? body : teamAnswer.parse(body);
  if ("confirm" in answer) return answer.confirm;
  const { workflows, ...saved } = answer.saved;
  // A refresh can take seconds, and the page shows the change at once.
  replaceSnapshot((old) => ({
    ...old,
    ...saved,
    workflows: { ...(old.workflows ?? { runs: [] }), ...workflows },
  }));
}

// Sends what the owner chose. `ask` gets what Ducky wants to be confirmed first.
export function useTeamSend({
  ask,
  done,
}: {
  ask: (confirm: Confirm) => void;
  done: () => void;
}) {
  const { notify, refresh } = useDucky();
  const gone = useGone();
  return useMutation({
    mutationKey: holding("team"),
    mutationFn: sendTeam,
    onSuccess(confirm) {
      if (!confirm) done();
      else if (gone.current)
        notify("Nothing was changed, because Ducky needs your answer.", true);
      else ask(confirm);
    },
    onError(error) {
      if (gone.current) notify(error.message, true);
    },
    onSettled: () => void refresh(),
  });
}

// The place for a question, over the page or over the dialog on screen.
export const AskContext = createContext<
  { ask: (question: Question) => void; busy: boolean } | undefined
>(undefined);

export function useAsk() {
  const asking = useContext(AskContext);
  if (!asking) throw new Error("Show this inside TeamQuestions.");
  return asking;
}

// Sends an edit as its form does without a team, or asks where it goes.
export function useEdit() {
  const { data } = useDucky();
  const { ask, busy } = useAsk();
  return {
    busy,
    send({
      edit,
      more,
      plain,
      done,
    }: {
      edit: TeamEdit;
      more?: string;
      plain: () => void;
      done: () => void;
    }) {
      const question = questionOf(edit, data, more);
      if (question) ask({ ...question, done });
      else plain();
    },
  };
}
