import {
  keepPreviousData,
  useMutation,
  useMutationState,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Ban } from "lucide-react";
import { useState } from "react";
import { z } from "zod";
import { ownCorrection } from "../../shared/schema/choices.ts";
import { type LessonRequest } from "../../shared/schema/lessons.ts";
import { read, send } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { ago } from "../../shared/state/work.ts";
import { Explain } from "./Explain.tsx";

type Never = Extract<LessonRequest, { type: "never" }>;

const few = 5;

// What the owner wrote to change the work of a bot, with "Never again" beside each one. In a
// task, only those of its launches.
export function OwnCorrections({
  projectId,
  works,
  stamp = "",
}: {
  projectId: string;
  works?: string[];
  // It changes when there can be new ones.
  stamp?: string;
}) {
  const { report } = useDucky();
  const client = useQueryClient();
  const key = ["corrections", projectId];
  const [all, setAll] = useState(false);
  const { data, error, refetch } = useQuery({
    queryKey: [...key, works?.join(), stamp],
    retry: false,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      read(
        "/api/lessons/corrections?" +
          new URLSearchParams({
            project: projectId,
            ...(works && { works: works.join() }),
          }),
        z.array(ownCorrection),
        { signal, failure: "Ducky could not read your corrections." },
      ),
  });
  const mutationKey = ["never", projectId];
  const { mutate, ...change } = useMutation({
    mutationKey,
    // One after the other, so that a quick second choice is not lost.
    scope: { id: "never " + projectId },
    async mutationFn(request: Never) {
      await send("/api/lessons", request, "Nothing was changed.");
      await client.invalidateQueries({ queryKey: key });
    },
    onSuccess: (_, { on }) =>
      report(on ? "An agent will read it" : "It is one correction again"),
  });
  const sending = useMutationState({
    filters: { mutationKey, status: "pending" },
    select: ({ state }) => state.variables as Never,
  });
  // A task without one needs no part, and no reason.
  const own = (data ?? []).filter(
    (c) => !works || works.includes(c.runId ?? ""),
  );
  if (works && !own.length) return null;
  const more = own.length - few;
  return (
    <section className="own-corrections" aria-label="Your corrections">
      <span className="name-about">
        <h4>Your corrections</h4>
        <Explain of="never" />
      </span>
      {error && (
        <p role="alert" className="failed">
          {error.message}{" "}
          <button className="inline-action" onClick={() => void refetch()}>
            Try again
          </button>
        </p>
      )}
      {data && !own.length && (
        <p className="muted">
          You sent no work back yet. What you write to change the work of a bot
          is here.
        </p>
      )}
      <ul>
        {own.slice(0, all ? undefined : few).map((c) => {
          const saving = sending.findLast((s) => s.correction === c.id);
          const never = saving?.on ?? c.never;
          return (
            <li key={c.id}>
              <p className="own-words">{c.said}</p>
              <div className="lesson-actions">
                <small className="muted">{ago(c.at)}</small>
                {c.used ? (
                  <small>A rule has it</small>
                ) : (
                  <button
                    className="secondary"
                    aria-pressed={never}
                    onClick={() =>
                      mutate({
                        ...{ type: "never", projectId, correction: c.id },
                        on: !never,
                      })
                    }
                  >
                    <Ban />
                    Never again
                  </button>
                )}
              </div>
              {change.error && change.variables?.correction === c.id && (
                <p role="alert" className="failed">
                  {change.error.message}
                </p>
              )}
            </li>
          );
        })}
      </ul>
      {more > 0 && !all && (
        <button className="textbtn" onClick={() => setAll(true)}>
          Show {more} more
        </button>
      )}
    </section>
  );
}
