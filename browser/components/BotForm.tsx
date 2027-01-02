import { pathOf } from "../../shared/places.ts";
import { hasCode } from "../../shared/tasks.ts";
import { homeOf } from "../../services/none/index.ts";
import { tasksIn } from "../../services/index.ts";
import { Undo2 } from "lucide-react";
import { useId, useState } from "react";
import { formatExcess } from "../../shared/bots.ts";
import { bugTestUses } from "../../shared/bug-tests.ts";
import { chatJobs } from "../../shared/chat.ts";
import {
  defaultFormat,
  designs,
  formatOf,
  hasSteps,
  withSteps,
} from "../../shared/designs.ts";
import { botDifferences } from "../../shared/follow-differences.ts";
import {
  followsSkill,
  joined,
  linkOf,
  longestOf,
} from "../../shared/follow-sync.ts";
import { nameLimit, type Bot } from "../../shared/schema/bots.ts";
import { formatLimit, instructionLimit } from "../../shared/schema/launch.ts";
import {
  canReview,
  kindOf,
  kinds as allKinds,
  usesAt,
  usesOf,
  type KindId,
} from "../../shared/schema/kinds.ts";
import { ownKind } from "../../shared/own-bots.ts";
import { pictures } from "../../shared/schema/pictures.ts";
import {
  profileOf,
  withoutPull,
  type ProfileId,
} from "../../shared/schema/profiles.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { talkJob } from "../../shared/talks.ts";
import { canLearn, lessonsIn, withLessons } from "../../shared/team-lessons.ts";
import { teamNameOf } from "../../shared/team.ts";
import { reviewsInterface, testsProduct } from "../../shared/testing.ts";
import { firstLook } from "../../shared/first-bot.ts";
import { nameProblem, useBotChange } from "../lib/bots.ts";
import { accountsOf, whereName } from "../../shared/state/computers.ts";
import { useDucky } from "../lib/ducky.ts";
import { setupFor } from "../lib/setup.ts";
import { isTeam, useAsk } from "../lib/team.ts";
import { toolsOf } from "../../shared/state/work.ts";
import { placeOf } from "./Accounts.tsx";
import { AgentFields, useAgentChoice } from "./AgentFields.tsx";
import { BotPicture } from "./BotTag.tsx";
import { CommenterNote, CommentsOption, useCommenter } from "./Commenter.tsx";
import { firstOrchestrator } from "./OrchestratorSelect.tsx";
import { draftOf, jobOf, jobProblem, OwnJobFields } from "./OwnJob.tsx";
import { SetupsThere } from "./SetupsThere.tsx";
import { LessonsOfBot, useNewLesson } from "./TeamLessons.tsx";
import { useDetour } from "./useDetour.ts";

export const concurrency =
  "One bot can work on several tasks at the same time. Each start is a new agent, without memory of the others.";

const listed = new Intl.ListFormat("en", { type: "disjunction" });

// What a use says to do in a project whose work stays on this Mac.
const doneHere = (use: ProfileId) =>
  use === "findings-fixer"
    ? "Check the findings of the review, fix the valid ones and verify."
    : withoutPull(profileOf(use).description);

// Whether a bot can do this there. A workflow asks for the others without a pull request.
const runsWithoutPull = (use: ProfileId) =>
  !["conflict-fixer", "ci-fixer", "review-fixer", "docs-updater"].includes(use);

// Where a bot of this kind can do something.
function placesOf(kind: KindId, use: ProfileId, stays: boolean) {
  const places = [
    ...(usesAt(kind, "task").includes(use) ? ["on a task"] : []),
    ...(!stays && usesAt(kind, "pull").includes(use)
      ? ["on a pull request"]
      : []),
  ];
  if (places.length) return listed.format(places);
  if (use === talkJob) return "in a conversation of the task";
  if (use === "cleanup-finder" || use === "start-chooser")
    return "on a project";
  return chatJobs.includes(use)
    ? "in a conversation of the project"
    : "in a workflow";
}

// One sentence for each thing that a bot of this kind can be asked to do.
export const Uses = ({
  kind,
  stays = false,
}: {
  kind: KindId;
  // The work of the project stays on this Mac.
  stays?: boolean;
}) => (
  <ul className="uses" aria-label={`What ${kindOf(kind).name} means`}>
    {usesOf(kind)
      .filter((use) => !bugTestUses.includes(use))
      .filter((use) => !stays || runsWithoutPull(use))
      .map((use) => {
        const { description, use: name } = profileOf(use);
        return (
          <li key={use}>
            <b>{stays ? withoutPull(name) : name}</b>{" "}
            <span>{placesOf(kind, use, stays)}</span>
            <small>{stays ? doneHere(use) : description}</small>
          </li>
        );
      })}
  </ul>
);

type Look = Pick<Bot, "name" | "picture" | "instructions">;

// The bot of a team that this one follows, and what its project adds.
export function followedBy(bot: Bot, data: Snapshot) {
  const link = linkOf(data, bot.sourceId)?.bots.find(
    (l) => l.id === bot.id && !l.as,
  );
  const theirs = data.bots?.find((b) => b.id === link?.from && !b.deleted);
  return link && theirs && { from: link.from, more: link.more ?? "", theirs };
}

// The fields of a new bot, or of the one to change.
export function BotForm({
  project,
  bot,
  kinds = allKinds.map((k) => k.id),
  focused = false,
  lesson,
  saved,
  cancel,
}: {
  project: DuckyProject;
  bot?: Bot;
  // The kinds to choose from. A new bot starts with the first one.
  kinds?: KindId[];
  // It takes the place of another form, whose button had the focus.
  focused?: boolean;
  // The text of a lesson of its team to add.
  lesson?: string;
  saved: (bot: Bot) => void;
  cancel: () => void;
}) {
  const { data } = useDucky();
  const { bots = [] } = data;
  const { sourceId } = project;
  const inTeam = isTeam(project);
  const team = linkOf(data, sourceId)?.team;
  const teamName = team && teamNameOf(data, team);
  const tools = toolsOf(data, sourceId);
  // One that stops answering later does not move the form.
  const [opening] = useState(() => firstOrchestrator(tools));
  const setup = (kind: KindId) => setupFor(data, { sourceId, kind }, opening);
  const [id] = useState(() => bot?.id ?? crypto.randomUUID());
  const [followed] = useState(() => bot && followedBy(bot, data));
  const [more, setMore] = useState(followed?.more ?? "");
  const [kind, setKind] = useState(bot?.kind ?? kinds[0]);
  const [look, setLook] = useState<Look>(() =>
    followed
      ? { ...bot!, instructions: followed.theirs.instructions }
      : (bot ?? firstLook(bots, sourceId, kinds[0])),
  );
  const { name, picture, instructions } = look;
  // What the owner chose or wrote stays with another kind.
  const [touched, setTouched] = useState<Partial<Look>>(bot ?? {});
  const [posting, setPosting] = useState(bot?.comments ?? false);
  const [createsIssues, setCreatesIssues] = useState(!!bot?.createsIssues);
  const [format, setFormat] = useState(() => formatOf(bot ?? {}));
  const [draft, setDraft] = useState(() => draftOf(data, bot?.job));
  const { away, form, leaveTo, back } = useDetour<"chief">();
  const pictureName = useId();
  const owns = kind === ownKind;
  const postable = canReview(kind);
  const leads = kind === "chief";
  const creates = kind === "assistant";
  const chats = leads || creates;
  const drawing = usesOf(kind).some(designs);
  // Without a code service, every review goes to Ducky.
  const posts = postable && (inTeam || hasCode(project));
  const commenting = useCommenter(project.id, posts && !inTeam);
  const choice = useAgentChoice({
    tools,
    place: (tool) => placeOf(sourceId, accountsOf(data, sourceId, tool)),
    initial: () => bot?.settings ?? setup(kinds[0]),
  });
  const { ask } = useAsk();
  const change = useBotChange((request) => {
    if (request.type === "save") saved(request.bots[0]);
  });
  // A bot can get a new name while its tool does not answer.
  const same = bot && !choice.changed;
  const { account } = choice.accounts;
  const settings = same
    ? bot.settings
    : account &&
      !choice.blocked && {
        ...choice.value,
        account: choice.value.account ?? account.id,
      };
  const wrongName = nameProblem(bots, { id, name, sourceId });
  const drawn = format.trim();
  const job = owns ? jobOf(draft) : undefined;
  const adding = useNewLesson({ id, lesson, sourceId });
  const own = lessonsIn(instructions);
  // One that follows a skill has no text, so it has no lesson either.
  const learns = canLearn({ job });
  const isBlocked = learns && adding.blocked(instructions);
  // Without an answer, a full bot stops the save.
  const full = learns ? (adding.into(id, instructions) ?? instructions) : "";
  const whole = joined(full, more);
  const wrongJob =
    owns &&
    (jobProblem(draft, own.text) ??
      (draft.skill && more.trim() ? followsSkill({ name }) : undefined));
  const tooLong = whole.length - longestOf({ job });
  const excess = formatExcess(
    {
      ...{ format: drawn, instructions: whole, kind, sourceId },
      settings: choice.value,
    },
    project.repository,
  );
  const over = drawn.length - formatLimit;
  const wrongFormat =
    drawing &&
    (!drawn
      ? "Write a format, or use the default one."
      : over > 0
        ? `The format is ${over} ${over === 1 ? "character" : "characters"} too long. Shorten it.`
        : excess > 0 &&
          `The prompt of a design is ${excess} ${excess === 1 ? "character" : "characters"} too long. Shorten the format or the instructions.`);
  function edit(part: Partial<Look>) {
    setLook({ ...look, ...part });
    setTouched({ ...touched, ...part });
  }
  function changeKind(next: KindId) {
    setKind(next);
    setLook({ ...firstLook(bots, sourceId, next), ...touched });
    if (!bot && !choice.changed) choice.fill(setup(next));
  }
  function save() {
    if (!settings || wrongName || wrongFormat || wrongJob || tooLong > 0)
      return;
    if (isBlocked) return;
    const next: Bot = {
      id,
      sourceId,
      name: name.trim(),
      picture,
      kind,
      settings,
      instructions: full,
      comments: postable && posting,
      createsIssues: (creates && createsIssues) || undefined,
      format: drawing && drawn !== defaultFormat ? drawn : undefined,
      job,
    };
    // What only this project adds is no question for the others.
    if (
      followed &&
      instructions === followed.theirs.instructions &&
      !botDifferences({ ...bot!, instructions }, next).length
    )
      ask({
        title: `Save what this project adds to ${name}`,
        request: { type: "more", sourceId, bot: followed.from, more },
        done: () => saved(next),
      });
    else
      change.mutate(
        { type: "save", bots: [next, ...(learns ? adding.others : [])] },
        followed ? more : undefined,
      );
  }
  return (
    <>
      {away && (
        <>
          <h2>The Chief of Staff of {project.name}</h2>
          <BotForm
            {...{ project, kinds: ["chief"], focused: true }}
            saved={() => back(".own-when")}
            cancel={() => back()}
          />
        </>
      )}
      <div ref={form} tabIndex={-1} hidden={!!away}>
        <small>
          {inTeam
            ? project.name
            : `${project.name} · ${pathOf(homeOf(project.repository))}`}
        </small>
        <fieldset disabled={change.isPending}>
          <label>
            Name
            <input
              autoFocus={focused}
              value={name}
              maxLength={nameLimit}
              onChange={(e) => edit({ name: e.target.value })}
            />
          </label>
          {wrongName && <small role="alert">{wrongName}</small>}
          <fieldset className="bot-pictures">
            <legend>Picture</legend>
            {pictures.map((p) => (
              <label key={p} title={p}>
                <input
                  type="radio"
                  name={pictureName}
                  aria-label={p}
                  checked={p === picture}
                  onChange={() => edit({ picture: p })}
                />
                <BotPicture picture={p} />
              </label>
            ))}
          </fieldset>
          <label>
            Kind
            <select
              value={kind}
              onChange={(e) => changeKind(e.target.value as KindId)}
            >
              {kinds.map((id) => (
                <option key={id} value={id}>
                  {id === ownKind ? "A job of your own" : kindOf(id).name}
                </option>
              ))}
            </select>
          </label>
          {!owns && <Uses kind={kind} stays={!inTeam && !hasCode(project)} />}
          <AgentFields
            choice={choice}
            use={
              <>
                {choice.computer && !choice.missing && (
                  <small>Accounts of {whereName(data, choice.computer)}</small>
                )}
                {settings && !!data.computers?.length && (
                  <SetupsThere
                    {...{ settings, bot: bot?.id }}
                    computers={data.computers.map((c) => c.id)}
                  />
                )}
              </>
            }
          />
          {posts && (
            <>
              <CommentsOption checked={posting} onChange={setPosting} />
              {posting && !inTeam && <CommenterNote {...commenting} />}
            </>
          )}
          {creates && tasksIn(project.tasks).prompts.create && (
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
          {owns ? (
            <OwnJobFields
              {...{ draft, name, project, set: setDraft }}
              addChief={() => leaveTo("chief")}
              label={followed ? `What it does in ${teamName}` : "What it does"}
              instructions={own.text}
              write={(text) =>
                edit({ instructions: withLessons(text, own.lessons) })
              }
            />
          ) : (
            <label>
              {followed
                ? `Instructions of ${teamName} (optional)`
                : "Instructions of this bot (optional)"}
              <textarea
                placeholder="What each of its agents must know…"
                value={own.text}
                maxLength={instructionLimit.project}
                onChange={(e) =>
                  edit({
                    instructions: withLessons(e.target.value, own.lessons),
                  })
                }
              />
            </label>
          )}
          {learns && (
            <LessonsOfBot
              {...{ adding, id, instructions }}
              change={(lessons) =>
                edit({ instructions: withLessons(own.text, lessons) })
              }
            />
          )}
          {followed && (
            <label>
              More instructions for this project (optional)
              <textarea
                placeholder="What only this project needs…"
                value={more}
                maxLength={instructionLimit.project}
                onChange={(e) => setMore(e.target.value)}
              />
            </label>
          )}
          {tooLong > 0 && (
            <p role="alert" className="failed">
              {lessonsIn(full).lessons.length > 0
                ? `The instructions of ${name.trim() || "this bot"}, with its lessons, are`
                : "Both instructions are"}{" "}
              {tooLong} {tooLong === 1 ? "character" : "characters"} too long
              {lessonsIn(full).lessons.length > 0
                ? ". Shorten them, or remove a lesson."
                : " together. Shorten one of them."}
            </p>
          )}
          {drawing && (
            <>
              <label>
                Format of the design
                <textarea
                  className="design-format"
                  value={format}
                  onChange={(e) => setFormat(e.target.value)}
                />
              </label>
              {drawn && !hasSteps(drawn) && (
                <p className="waiting">
                  This format has no steps for the bot that writes the code, so
                  that bot chooses them itself.{" "}
                  <button
                    className="inline-action"
                    onClick={() => setFormat(withSteps(drawn))}
                  >
                    Add the steps for the builder
                  </button>
                </p>
              )}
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
          {wrongJob && (
            <p role="alert" className="failed">
              {wrongJob}
            </p>
          )}
          {usesOf(kind).some(testsProduct) && (
            <small>
              If the project does not explain how to start the app with test
              data and how to take a screenshot of it, write it here. To check
              the tests, it only needs to know how to run them.
            </small>
          )}
          {usesOf(kind).some(reviewsInterface) && (
            <small>
              It looks at the screens of the app. The technical design of a task
              comes from an Architect. If the project does not explain how to
              start the app with test data, write it here.
            </small>
          )}
          {chats && (
            <small className="mb-3">
              {leads
                ? `Say what matters most in ${inTeam ? "a" : "this"} project. Only one teammate at a time leads the work of a project.`
                : "Say what its conversations are for. It has one at a time in each project."}
            </small>
          )}
          <p className="muted empty:hidden">
            {!chats && concurrency}
            {bot &&
              " A change applies to the next starts. It changes no running agent and no planned agent."}
            {!bot &&
              !inTeam &&
              teamName &&
              ` This bot is only in this project. For one in all the projects of ${teamName}, create it there.`}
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
              disabled={
                !settings ||
                !!wrongName ||
                !!wrongFormat ||
                !!wrongJob ||
                tooLong > 0 ||
                isBlocked
              }
              onClick={save}
            >
              {bot ? "Save bot" : "Create bot"}
            </button>
          </div>
        </fieldset>
      </div>
    </>
  );
}
