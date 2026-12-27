import { Check, Pencil, Trash2 } from "lucide-react";
import { mergedBots } from "../../shared/bots.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import {
  aKind,
  canReview,
  kindOf,
  type KindId,
} from "../../shared/schema/kinds.ts";
import { profileOf } from "../../shared/schema/profiles.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { useBotChange } from "../lib/bots.ts";
import { useDucky } from "../lib/ducky.ts";
import { BotState, setupKey } from "./BotState.tsx";
import { BotTag } from "./BotTag.tsx";

type Props = { project: DuckyProject; bots: Bot[] };

// What the owner has to look at after the update that gave each bot a kind. It goes away
// once they did.
export function MergedBots({ project, bots }: Props) {
  const { report, show } = useDucky();
  const { alike, instructed } = mergedBots(bots, project.sourceId);
  const change = useBotChange(() => report("Kept as they are"));
  const keep = (looked: Bot[]) =>
    change.mutate({ type: "keep", ids: looked.map((b) => b.id) });
  if (!alike.length && !instructed.length) return null;
  return (
    <div className="merged-bots">
      {instructed.map((bot) => (
        <section
          key={bot.id}
          className="panel"
          aria-label={"Check " + bot.name}
        >
          <h3>Check {bot.name}</h3>
          <p>
            Before the update, <BotTag bot={bot} /> only followed its
            instructions. It is {aKind(bot.kind)} now. Its instructions did not
            change, and they come after the prompt of its kind. Choose another
            kind if this one does not fit.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              className="secondary"
              onClick={() => show({ kind: "editBot", project, bot })}
            >
              <Pencil />
              Change {bot.name}
            </button>
            <button
              className="secondary"
              disabled={change.isPending}
              onClick={() => keep([bot])}
            >
              <Check />
              This kind is right
            </button>
          </div>
        </section>
      ))}
      {alike.map(({ kind, bots }) => {
        const looked = bots.filter((b) => b.was && b.was !== "custom");
        return (
          <Alike key={kind} project={project} kind={kind} bots={bots}>
            {looked.length > 0 && (
              <button
                className="secondary"
                disabled={change.isPending}
                onClick={() => keep(looked)}
              >
                <Check />
                Keep them all
              </button>
            )}
          </Alike>
        );
      })}
      {change.error && (
        <p role="alert" className="failed">
          {change.error.message}
        </p>
      )}
    </div>
  );
}

// The bots of one kind, with only what differs between them.
function Alike({
  project,
  kind,
  bots,
  children,
}: Props & { kind: KindId; children: React.ReactNode }) {
  const { show } = useDucky();
  const { name } = kindOf(kind);
  const differs = (part: (bot: Bot) => unknown) =>
    new Set(bots.map((b) => JSON.stringify(part(b) ?? null))).size > 1;
  const setup = differs(({ settings }) => {
    const { account, orchestrator, provider, model, reasoning } = settings;
    return [account, orchestrator, provider, model, reasoning];
  });
  const instructions = differs((b) => b.instructions.trim());
  const comments = canReview(kind) && differs((b) => b.comments);
  const issues = differs((b) => !!b.createsIssues);
  const format = differs((b) => b.format);
  const same = !(setup || instructions || comments || issues || format);
  return (
    <section
      className="panel"
      aria-label={`${bots.length} bots of the kind ${name}`}
    >
      <h3>
        {bots.length} bots of the kind {name}
      </h3>
      <p>
        One {name} can now do the work of all of them. Keep them, or delete
        those that you do not need. Ducky deletes none by itself.{" "}
        {same
          ? "They differ only in their name and picture."
          : "This is how they differ:"}
      </p>
      <ul>
        {bots.map((bot) => (
          <li key={bot.id}>
            <div>
              <BotTag bot={bot} />
              {bot.was && (
                <small className="block">
                  Before the update: {profileOf(bot.was).use}
                </small>
              )}
              {setup && (
                <BotState key={setupKey(bot)} bot={bot} project={project} />
              )}
              {comments && (
                <small className="block">
                  {bot.comments
                    ? "Posts its reviews on GitHub"
                    : "Does not post its reviews on GitHub"}
                </small>
              )}
              {issues && (
                <small className="block">
                  {bot.createsIssues
                    ? "Can create issues"
                    : "Creates no issues"}
                </small>
              )}
              {format && (
                <small className="block">
                  {bot.format
                    ? "Its own format of the design"
                    : "The default format of the design"}
                </small>
              )}
              {instructions &&
                (bot.instructions.trim() ? (
                  <details>
                    <summary>Its instructions</summary>
                    <pre>{bot.instructions}</pre>
                  </details>
                ) : (
                  <small className="block">No instructions</small>
                ))}
            </div>
            <button
              className="secondary failed"
              aria-label={"Delete " + bot.name}
              onClick={() =>
                show({ kind: "bot", project, id: bot.id, deleting: true })
              }
            >
              <Trash2 />
              Delete
            </button>
          </li>
        ))}
      </ul>
      {children}
    </section>
  );
}
