// The version of Ducky. Nobody knows at once how it ends, so `done` only says that it was asked.
import { z } from "zod";
import { text } from "../../shared/schema/basics.ts";
import {
  gatewayNote,
  updateWords,
  type UpdateRequest,
  type UpdateStatus,
} from "../../shared/schema/updates.ts";
import { defineShared, type Action } from "../confirmations.ts";
import { lookFor } from "../setup/again.ts";
import { madeDraft, wrong, type Made } from "./doing.ts";

const short = (commit: string) => commit.slice(0, 7);

// A long list hides what matters.
const mostShown = 30;

function toNewer({ offer, other, problem, repository }: UpdateStatus) {
  if (!offer) throw wrong(problem ?? "There is no update now.");
  const { changes, commands, commit, gateway, gatewayCommands = [] } = offer;
  if (commands)
    throw wrong(
      "This update changes the services of this computer. Install it in the Ducky folder: " +
        commands.join(" && "),
    );
  const left = changes.length - mostShown;
  return {
    ...{ commit, repository, title: `Updates Ducky to ${short(commit)}.` },
    lines: [
      ...changes.slice(0, mostShown).map((c) => c.title),
      ...(left > 0 ? [`And ${left} more.`] : []),
    ],
    warnings: [
      ...(other && repository ? [updateWords.other(repository)] : []),
      ...(gateway ? [gatewayNote, ...gatewayCommands] : []),
    ],
  };
}

function toOlder({ previous }: UpdateStatus) {
  if (!previous) throw wrong("There is no version to return to.");
  const { commit, restores, services } = previous;
  return {
    ...{ commit, title: `Returns Ducky to ${short(commit)}.` },
    lines: restores ? [] : [updateWords.kept],
    warnings: [
      ...(restores ? [updateWords.restores(restores)] : []),
      ...(services ? [updateWords.services] : []),
    ],
  };
}

const action = (
  name: string,
  type: UpdateRequest["type"],
  about: string,
  target: (
    status: UpdateStatus,
  ) => Pick<Made, "lines" | "title" | "warnings"> &
    Pick<UpdateRequest, "commit" | "repository">,
) =>
  defineShared({
    ...{ name, command: "update", place: "ducky", needsCode: true },
    ...{ path: "/api/update", values: [], input: z.strictObject({}), about },
    async draft({ services }) {
      const status = await services.updates?.status();
      if (!status)
        throw wrong(
          "This copy of Ducky does not run from a release, so it cannot update itself.",
        );
      if (status.run?.active) throw wrong("An update is already running.");
      const { commit, repository, ...shown } = target(status);
      return madeDraft("/api/update", {
        ...{ ...shown, lines: [...(shown.lines ?? []), updateWords.away] },
        request: { type, commit, repository },
        seen: lookFor({ commit }),
        target: "version of Ducky",
        done: "Asked for the update. ducky update says how it goes.",
      });
    },
    // The route writes its progress before it starts anything.
    async happened({ services: { updates } }, { seen, takenAt }) {
      const { commit } = z.object({ commit: text }).parse(JSON.parse(seen.of));
      const run = updates?.lastRun();
      const began =
        run?.commit === commit &&
        !!takenAt &&
        run.at >= takenAt &&
        !(run.step === "failed" && run.during === "start");
      if (began) return "done";
      return (await updates?.status())?.live.commit === commit
        ? "done"
        : "nothing";
    },
  });

export const updateActions: Action[] = [
  action(
    ...(["update-install", "update"] as const),
    "Installs the update that ducky update shows.",
    toNewer,
  ),
  action(
    ...(["update-return", "rollback"] as const),
    "Returns to the version before.",
    toOlder,
  ),
];
