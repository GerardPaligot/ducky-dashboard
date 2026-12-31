import { chiefOf } from "../../shared/blocked.ts";
import { jobLimit } from "../../shared/schema/bots.ts";
import {
  ownPlace,
  whenLimit,
  type OwnJob,
  type OwnPlace,
} from "../../shared/schema/own-job.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { ownBotsOf, placeNames } from "../../shared/state/own-bots.ts";
import { hasCode } from "../../shared/tasks.ts";
import { useDucky } from "../lib/ducky.ts";
import { isTeam } from "../lib/team.ts";
import { TryIt } from "./TryIt.tsx";
import { useSkills } from "./useOwnBots.ts";

// What the owner writes for a job of their own. The sentence and the number are saved only
// when they are right.
export type JobDraft = Omit<OwnJob, "when" | "perDay"> & {
  when: string;
  perDay: string;
};

export const draftOf = (data: Snapshot, job?: OwnJob): JobDraft => ({
  ...(job ?? {
    ...{ on: "task", writes: false, asks: ownBotsOf(data).asks },
  }),
  when: job?.when ?? "",
  perDay: String(job?.perDay ?? 5),
});

export const jobOf = ({ perDay, when, ...draft }: JobDraft): OwnJob => ({
  ...draft,
  when: when.trim() || undefined,
  perDay: Number(perDay),
});

// Why it cannot be saved.
export function jobProblem({ perDay, skill }: JobDraft, instructions: string) {
  if (!skill && !instructions.trim())
    return "Write what it does, or choose a skill.";
  const count = Number(perDay);
  if (!Number.isInteger(count) || count < 1 || count > 50)
    return "Choose 1 to 50 starts in one day.";
}

const noReader =
  "Nobody can read this sentence, because this project has no Chief of Staff. The bot starts only by click.";

export function OwnJobFields({
  addChief,
  draft,
  instructions,
  label,
  name,
  project,
  set,
  write,
}: {
  // Shows the form of a new Chief of Staff in the place of this one.
  addChief: () => void;
  draft: JobDraft;
  instructions: string;
  label: string;
  name: string;
  project: DuckyProject;
  set: (draft: JobDraft) => void;
  write: (instructions: string) => void;
}) {
  const { data } = useDucky();
  const inTeam = isTeam(project);
  const { data: skills = [], error } = useSkills(project.id, !inTeam);
  const { asks, on, perDay, skill, when, writes } = draft;
  const hasReader = inTeam || !!chiefOf(data.bots, project.sourceId);
  const edit = (part: Partial<JobDraft>) => set({ ...draft, ...part });
  // One that was removed since stays, so that saving does not change it.
  const names = [
    ...new Set([...(skill ? [skill] : []), ...skills.map((s) => s.name)]),
  ];
  function choose(next: string) {
    const said = skills.find((s) => s.name === next)?.schedule;
    // What the owner wrote stays.
    edit({
      skill: next || undefined,
      when: when.trim() ? when : (said ?? when),
    });
    if (next) write("");
  }
  return (
    <>
      {names.length > 0 && (
        <label>
          Its job
          <select value={skill ?? ""} onChange={(e) => choose(e.target.value)}>
            <option value="">I write it here</option>
            {names.map((n) => (
              <option key={n} value={n}>
                Skill: {n}
              </option>
            ))}
          </select>
        </label>
      )}
      {error && <small className="waiting">{error.message}</small>}
      {skill ? (
        <small>
          It follows this skill of the project, as it is in the default branch.
        </small>
      ) : (
        <label>
          {label}
          <textarea
            rows={5}
            placeholder="Read the new task. Say which part of the app it is about, and what is missing in it…"
            value={instructions}
            maxLength={jobLimit}
            onChange={(e) => write(e.target.value)}
          />
        </label>
      )}
      <label>
        When it starts (optional)
        <textarea
          rows={2}
          placeholder="When a new task has no clear goal…"
          value={when}
          maxLength={whenLimit}
          // It is one sentence, also after a paste.
          onChange={(e) =>
            edit({ when: e.target.value.replace(/\s*\n\s*/g, " ") })
          }
        />
      </label>
      {hasReader ? (
        <small>
          The Chief of Staff compares it with what happens in the project.
          Without it, the bot starts only by click.
        </small>
      ) : (
        <p className="missing-bot">
          {noReader}{" "}
          <button type="button" className="secondary" onClick={addChief}>
            Create a Chief of Staff
          </button>
        </p>
      )}
      <label>
        What each start is about
        <select
          value={on}
          onChange={(e) => edit({ on: e.target.value as OwnPlace })}
        >
          {ownPlace.options
            .filter(
              (p) => p !== "pull" || p === on || inTeam || hasCode(project),
            )
            .map((p) => (
              <option key={p} value={p}>
                {placeNames[p]}
              </option>
            ))}
        </select>
      </label>
      <label>
        What it may do
        <select
          value={writes ? "code" : "read"}
          onChange={(e) => edit({ writes: e.target.value === "code" })}
        >
          <option value="read">Only read</option>
          <option value="code">Change code</option>
        </select>
      </label>
      <small>
        {writes
          ? "Its code goes through the workflow of the project, on a branch of its own. It closes no task."
          : "Its result goes to you in Ducky. It changes nothing."}
      </small>
      <label className="related-option">
        <input
          type="checkbox"
          checked={asks}
          onChange={(e) => edit({ asks: e.target.checked })}
        />
        Ask me before each start
      </label>
      {on === "pull" && !asks && (
        <small>It always asks you for a pull request from a fork.</small>
      )}
      <label>
        Starts in one day at most
        <input
          type="number"
          {...{ min: 1, max: 50, value: perDay }}
          onChange={(e) => edit({ perDay: e.target.value })}
        />
      </label>
      <small>Your clicks do not count.</small>
      {!inTeam && (
        <TryIt
          {...{ name, project }}
          job={{ on, when, writes }}
          problem={
            hasReader ? undefined : "This project has no Chief of Staff."
          }
        />
      )}
    </>
  );
}
