import { Undo2 } from "lucide-react";
import { useState } from "react";
import { formatExcess } from "../../shared/bots.ts";
import { chatJob } from "../../shared/chat.ts";
import { defaultFormat, designs, formatOf } from "../../shared/designs.ts";
import { pictures, nameLimit, type Bot } from "../../shared/schema/bots.ts";
import { instructionLimit } from "../../shared/schema/launch.ts";
import {
  canPost,
  profileOf,
  profiles,
  type ProfileId,
} from "../../shared/schema/profiles.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { testsProduct } from "../../shared/testing.ts";
import { firstLook, nameProblem, useBotChange } from "../lib/bots.ts";
import { useDucky } from "../lib/ducky.ts";
import { setupFor } from "../lib/setup.ts";
import { toolsOf } from "../lib/work.ts";
import { AgentFields, useAgentChoice } from "./AgentFields.tsx";
import { BotPicture } from "./BotTag.tsx";
import { CommenterNote, CommentsOption, useCommenter } from "./Commenter.tsx";
import { firstOrchestrator } from "./OrchestratorSelect.tsx";

export const concurrency =
  "One bot can work on several tasks at the same time. Each start is a new agent, without memory of the others.";

// The fields of a new bot, or of the one to change.
export function BotForm({
  project,
  bot,
  job: firstJob = "auto",
  // The findings of a review always go to their author, never to a new bot.
  jobs = profiles.map((p) => p.id).filter((id) => id !== "findings-fixer"),
  saved,
  cancel,
}: {
  project: DuckyProject;
  bot?: Bot;
  job?: ProfileId;
  // The jobs to choose from.
  jobs?: readonly ProfileId[];
  saved: (bot: Bot) => void;
  cancel: () => void;
}) {
  const { data } = useDucky();
  const { bots = [] } = data;
  const { sourceId } = project;
  const tools = toolsOf(data, sourceId);
  // One that stops answering later does not move the form.
  const [opening] = useState(() => firstOrchestrator(tools));
  const setup = (job: ProfileId) => setupFor(data, { sourceId, job }, opening);
  const [id] = useState(() => bot?.id ?? crypto.randomUUID());
  const [job, setJob] = useState<ProfileId>(bot?.job ?? firstJob);
  const [look, setLook] = useState(
    () => bot ?? firstLook(bots, sourceId, firstJob),
  );
  const { name, picture } = look;
  // The name or the picture that the owner chose stays with another job.
  const [touched, setTouched] = useState({ name: !!bot, picture: !!bot });
  const [instructions, setInstructions] = useState(bot?.instructions ?? "");
  const [posting, setPosting] = useState(bot?.comments ?? true);
  const [createsIssues, setCreatesIssues] = useState(!!bot?.createsIssues);
  const [format, setFormat] = useState(() => formatOf(bot ?? {}));
  const postable = canPost(job);
  const chats = job === chatJob;
  const commenting = useCommenter(project.id, postable);
  const choice = useAgentChoice({
    tools,
    place: { project: sourceId },
    initial: () => bot?.settings ?? setup(firstJob),
  });
  const change = useBotChange((request) => {
    if (request.type === "save") saved(request.bots[0]);
  });
  // A bot can get a new name while its tool does not answer.
  const same = bot && !choice.changed;
  const { account } = choice.accounts;
  const settings = same
    ? bot.settings
    : account && !choice.blocked && { ...choice.value, account: account.id };
  const wrongName = nameProblem(bots, { id, name, sourceId });
  const drawn = format.trim();
  const excess = formatExcess(
    { format: drawn, instructions, job, settings: choice.value },
    project.repository,
  );
  const wrongFormat =
    designs(job) &&
    (!drawn
      ? "Write a format, or use the default one."
      : excess > 0 &&
        `The prompt of a design is ${excess} ${excess === 1 ? "character" : "characters"} too long. Shorten the format or the instructions.`);
  function changeJob(next: ProfileId) {
    const first = firstLook(bots, sourceId, next);
    setJob(next);
    setLook({
      name: touched.name ? name : first.name,
      picture: touched.picture ? picture : first.picture,
    });
    if (!bot && !choice.changed) choice.fill(setup(next));
  }
  function save() {
    if (!settings || wrongName || wrongFormat) return;
    change.mutate({
      type: "save",
      bots: [
        {
          id,
          sourceId,
          name: name.trim(),
          picture,
          job,
          settings,
          instructions,
          comments: postable && posting,
          createsIssues: (chats && createsIssues) || undefined,
          format: designs(job) && drawn !== defaultFormat ? drawn : undefined,
        },
      ],
    });
  }
  return (
    <>
      <small>
        {project.name} · {project.repository}
      </small>
      <fieldset disabled={change.isPending}>
        <label>
          Name
          <input
            value={name}
            maxLength={nameLimit}
            onChange={(e) => {
              setLook({ name: e.target.value, picture });
              setTouched({ ...touched, name: true });
            }}
          />
        </label>
        {wrongName && <small role="alert">{wrongName}</small>}
        <fieldset className="bot-pictures">
          <legend>Picture</legend>
          {pictures.map((p) => (
            <label key={p} title={p}>
              <input
                type="radio"
                name="picture"
                aria-label={p}
                checked={p === picture}
                onChange={() => {
                  setLook({ name, picture: p });
                  setTouched({ ...touched, picture: true });
                }}
              />
              <BotPicture picture={p} />
            </label>
          ))}
        </fieldset>
        <label>
          Job
          <select
            value={job}
            onChange={(e) => changeJob(e.target.value as ProfileId)}
          >
            {jobs.map((id) => (
              <option key={id} value={id}>
                {profileOf(id).job}
              </option>
            ))}
          </select>
        </label>
        <small>{profileOf(job).description}</small>
        <AgentFields choice={choice} />
        {postable && (
          <>
            <CommentsOption checked={posting} onChange={setPosting} />
            {posting && <CommenterNote {...commenting} />}
          </>
        )}
        {chats && project.tasks.tracker === "github" && (
          <>
            <label className="related-option">
              <input
                type="checkbox"
                checked={createsIssues}
                onChange={(e) => setCreatesIssues(e.target.checked)}
              />
              Can create issues
            </label>
            <small>
              {createsIssues
                ? "Its prompt allows it to create or edit an issue only after you say yes to its text."
                : "It gives you the text of an issue, and creates nothing."}
            </small>
          </>
        )}
        <label>
          Instructions of this bot (optional)
          <textarea
            placeholder="What each of its agents must know…"
            value={instructions}
            maxLength={instructionLimit.project}
            onChange={(e) => setInstructions(e.target.value)}
          />
        </label>
        {designs(job) && (
          <>
            <label>
              Format of the design
              <textarea
                className="design-format"
                value={format}
                onChange={(e) => setFormat(e.target.value)}
              />
            </label>
            {drawn !== defaultFormat && (
              <button
                className="secondary mb-3"
                onClick={() => setFormat(defaultFormat)}
              >
                <Undo2 />
                Use the default format
              </button>
            )}
          </>
        )}
        {wrongFormat && (
          <p role="alert" className="failed">
            {wrongFormat}
          </p>
        )}
        {testsProduct(job) && (
          <small>
            If the project does not explain how to start the app with test data,
            write it here.
          </small>
        )}
        {chats && (
          <small className="mb-3">
            Say what this conversation is for in this project. A project has one
            at a time.
          </small>
        )}
        <p className="muted empty:hidden">
          {!chats && concurrency}
          {bot &&
            " A change applies to the next starts. It changes no running agent and no planned agent."}
        </p>
        {change.error && (
          <p role="alert" className="failed">
            {change.error.message}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button className="secondary" onClick={cancel}>
            Cancel
          </button>
          <button
            className="primary"
            disabled={!settings || !!wrongName || !!wrongFormat}
            onClick={save}
          >
            {bot ? "Save bot" : "Create bot"}
          </button>
        </div>
      </fieldset>
    </>
  );
}
