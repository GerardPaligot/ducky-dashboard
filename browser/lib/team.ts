import { useMutation } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { type Bot, type BotSettings } from "../../shared/schema/bots.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { teamId, type CopyRequest } from "../../shared/schema/team.ts";
import {
  changedTeam,
  copyOf,
  copyProblem,
  isCopied,
  isWhole,
  offered,
  teamName,
  versionOf,
  withCopy,
} from "../../shared/team.ts";
import { nameProblem } from "./bots.ts";
import { client, holding } from "./client.ts";
import { Refused, send, Unreachable } from "./connection.ts";
import { useDucky } from "./ducky.ts";
import { useGone } from "./gone.ts";
import { refreshAccounts } from "./launch.ts";
import { withServices } from "../../shared/services.ts";

// My team, for the parts of the page that show the bots of a project. No agent starts
// there, so it needs no repository.
export const myTeam: DuckyProject = withServices({
  ...{ id: teamId, sourceId: teamId, workspaceId: teamId },
  ...{ name: teamName, workspaceName: teamName, repository: "" },
  // Its Assistants can have the right to create issues.
  tasks: { tracker: "github" },
});

export const isTeam = ({ sourceId }: Pick<DuckyProject, "sourceId">) =>
  sourceId === teamId;

export const teamCopies = `Changing ${teamName} does not change your projects.`;

export type Places = Pick<Snapshot, "bots" | "limits" | "workflows">;

// The setup of one bot in the project that gets it.
export type CopySetup = {
  // Absent while it cannot be used.
  settings?: BotSettings;
  // What the owner must change.
  problem?: string;
};

type Edit = Partial<Pick<Bot, "name" | "instructions">>;

// What one form copies. A bot that changes meanwhile loses what the owner wrote about it,
// and the others keep it.
export function useTeamCopy({
  from,
  to,
  repository,
  held,
  failure,
}: {
  from: string;
  to: string;
  // The one of the project that gets the bots.
  repository?: string;
  // What the form showed when it sent the copy, until Ducky refused it. The copy itself
  // is no change to check.
  held?: Places;
  failure?: string;
}) {
  const { data } = useDucky();
  const places: Places = held ?? data;
  const { bots: known = [], limits, workflows } = places;
  const version = useMemo(
    () => versionOf(from, to, places),
    [from, to, known, limits, workflows],
  );
  const [seen, setSeen] = useState(version);
  const [left, setLeft] = useState<string[]>([]);
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const [setups, setSetups] = useState<Record<string, CopySetup>>({});
  // Chosen once, so that asking again makes no second copy.
  const [ids] = useState(() => new Map<string, string>());
  const idOf = (bot: Bot) => {
    if (!ids.has(bot.id)) ids.set(bot.id, crypto.randomUUID());
    return ids.get(bot.id)!;
  };
  // The state of the original is a part of the key, so what was said of an older one is
  // forgotten.
  const editKey = (bot: Bot) => JSON.stringify(bot);
  const setupKey = ({ id, settings }: Bot) => JSON.stringify([id, settings]);
  const lines = offered(from, to, places).map((bot) => {
    const edit = edits[editKey(bot)];
    // My team takes a setup as it is, also when it cannot be used now.
    const setup: CopySetup | undefined =
      to === teamId ? { settings: bot.settings } : setups[setupKey(bot)];
    return {
      original: bot,
      name: edit?.name ?? bot.name,
      instructions: edit?.instructions ?? bot.instructions,
      renamed: edit?.name !== undefined,
      setup,
      left: left.includes(bot.id),
      setupKey: setupKey(bot),
    };
  });
  const taken = lines.filter((line) => !line.left);
  const request: CopyRequest = {
    ...{ from, to, seen },
    bots: taken.map(({ original, name, instructions, setup }) => ({
      ...{ from: original.id, id: idOf(original), instructions },
      name: name.trim(),
      settings: setup?.settings ?? original.settings,
    })),
  };
  const copy = copyOf(request, places);
  const others = to === teamId ? [] : known;
  const names = new Map(
    copy.bots.map((bot, i) => [
      taken[i].original.id,
      nameProblem([...others, ...copy.bots], bot),
    ]),
  );
  const arrived =
    !held &&
    known.some((b) => b.sourceId === to && [...ids.values()].includes(b.id));
  const changed =
    !held && !arrived && (version !== seen || failure === changedTeam);
  const reading = taken.some(({ setup }) => !setup);
  const settled =
    !reading &&
    taken.every(({ setup }) => setup?.settings) &&
    ![...names.values()].some(Boolean);
  // What no field above it says.
  const problem =
    settled && !changed && !arrived && taken.length
      ? copyProblem(request, places, repository)
      : undefined;
  return {
    ...{ from, to, places, lines, left, copy, request },
    whole: isWhole(to, places),
    // The copy is there: the answer to it was lost.
    arrived,
    changed,
    // The setup of a bot is not known yet.
    reading,
    // Something in the list needs the owner.
    stuck:
      !!problem ||
      taken.some(
        ({ original, setup }) => setup?.problem || names.get(original.id),
      ),
    problem,
    nameProblemOf: (bot: Bot) => names.get(bot.id),
    ready: settled && !changed && !arrived && !problem && taken.length > 0,
    leave: (bot: Bot, out: boolean) =>
      setLeft(out ? [...left, bot.id] : left.filter((id) => id !== bot.id)),
    edit: (bot: Bot, part: Edit) =>
      setEdits((old) => ({
        ...old,
        [editKey(bot)]: { ...old[editKey(bot)], ...part },
      })),
    setSetup: (key: string, setup?: CopySetup) =>
      setSetups(({ [key]: _, ...old }) =>
        setup ? { ...old, [key]: setup } : old,
      ),
    // The owner looked at the new state.
    check: () => setSeen(version),
  };
}

export type TeamCopy = ReturnType<typeof useTeamCopy>;

export async function sendCopy(request: CopyRequest) {
  await send("/api/team/copy", request, "The bots were not copied.").catch(
    (error) => {
      throw error instanceof Refused || error instanceof Unreachable
        ? error
        : new Error(
            "Ducky did not answer. Try again. It never copies the same bots twice.",
          );
    },
  );
  // A refresh can take seconds, and the page shows the bots at once.
  client.setQueryData<Snapshot>(
    ["snapshot"],
    (old) =>
      old &&
      (isCopied(request, old.bots)
        ? old
        : withCopy(old, copyOf(request, old), request.to)),
  );
}

export const addedNotice = ({ bots }: CopyRequest) =>
  bots.length === 1 ? "1 bot added" : `${bots.length} bots added`;

// Sends the copy of a dialog, then closes it.
export function useCopying(notice: (request: CopyRequest) => string) {
  const { finish, notify, refresh, report } = useDucky();
  const gone = useGone();
  const { error, isPending, isSuccess, mutate, reset, variables } = useMutation(
    {
      mutationKey: holding("team"),
      mutationFn: ({ request }: Pick<TeamCopy, "places" | "request">) =>
        sendCopy(request),
      onSuccess(_, { request }) {
        if (!gone.current) finish();
        report(notice(request));
        void refresh();
      },
      // The form then shows what is there now, and which accounts can be used.
      async onError(error) {
        if (gone.current) notify(error.message, true);
        void refreshAccounts();
        await refresh();
      },
    },
  );
  return {
    busy: isPending,
    failure: error?.message,
    held: isPending || isSuccess ? variables.places : undefined,
    reset,
    send: ({ places, request }: TeamCopy) => mutate({ places, request }),
  };
}
