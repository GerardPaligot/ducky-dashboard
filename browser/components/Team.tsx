import { codeName } from "../../services/index.ts";
import { Check, User, X } from "lucide-react";
import { useId, type ReactNode } from "react";
import { conditionOf } from "../../shared/rules.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { type Picture } from "../../shared/schema/pictures.ts";
import { useDucky } from "../lib/ducky.ts";
import { BesideName, Round } from "./BotTag.tsx";
import { CommenterNote } from "./Commenter.tsx";
import { type useNextSteps } from "./NextSteps.tsx";
import { PlaceChoice } from "./WhereReview.tsx";

export type Mate = { name: string; picture?: Picture };

export const you: Mate = { name: "You" };

// Ducky acts itself only to merge.
export const ducky: Mate = { name: "Ducky", picture: "duck" };

const namesOf = (bots: Bot[]) =>
  new Intl.ListFormat("en").format(bots.map((b) => b.name));

// Who continues after a launch, in the order of the work, until it comes back to the
// owner.
export function Team({
  accepted,
  next,
  on,
  author,
}: {
  // The name of the computer that does the work.
  on: string;
  // What a launch of `onlyByYou` writes.
  accepted: string;
  next: ReturnType<typeof useNextSteps>;
  // The bot of the launch.
  author: Mate;
}) {
  const { data, go } = useDucky();
  const { team, follow, setFollow, reviewers, wanted, want } = next;
  const { posting, commenting, start, withDesign, withoutDesign } = next;
  const { conditional, always, wantAlways } = next;
  const ruleId = useId();
  const { checker, checked, setChecked, byDucky, byYou, setByYou } = next;
  const { alone, onlyByYou, stays, work } = next;
  const { inDucky, place, placeable, setPlace } = next;
  // Without a bot, a step goes to the agent that wrote the code.
  const by = (step: { bot?: { id: string } }) =>
    step.bot
      ? (data.bots?.find((b) => b.id === step.bot!.id) ?? author)
      : author;
  const quiet = inDucky ? [] : wanted.filter((b) => !b.comments);
  const opening =
    team?.open || alone ? (
      <Step who={author}>opens the pull request</Step>
    ) : (
      <Step who={you}>open the pull request</Step>
    );
  return (
    <section className="team">
      <h3>
        {stays ? (
          `Then the team continues on ${on}`
        ) : (
          <label>
            Then the team continues
            <input
              type="checkbox"
              role="switch"
              className="switch"
              checked={follow}
              onChange={(e) => setFollow(e.target.checked)}
            />
          </label>
        )}
      </h3>
      {!team ? (
        <p>
          Nobody continues. You{" "}
          {alone
            ? "ask for the review of its pull request"
            : "open the pull request, ask for its review"}{" "}
          and merge it.
        </p>
      ) : (
        <>
          <ol aria-label="Next steps">
            {inDucky ? <Step who={author}>commits the work</Step> : opening}
            {reviewers.length > 0 && (
              <li>
                <Choice
                  legend={`Reviewers for this ${work}`}
                  bots={reviewers}
                  {...{ wanted, want }}
                />
                <small>review</small>
              </li>
            )}
            {team.fix && <Step who={by(team.fix)}>fixes the findings</Step>}
            {inDucky && !stays && opening}
            {checker && (
              <li>
                <Choice
                  legend={`Final check for this ${work}`}
                  bots={[checker]}
                  wanted={checked ? [checker] : []}
                  want={(_, on) => setChecked(on)}
                />
                <small>checks it</small>
              </li>
            )}
            {byDucky && !byYou ? (
              <Step who={ducky}>merges</Step>
            ) : (
              <Step who={you}>{stays ? "take the work" : "merge"}</Step>
            )}
          </ol>
          {stays && (
            <p>
              This project has no code service, so the work stays in its own
              branch on {on}. Nobody pushes it, and you merge it yourself.
            </p>
          )}
          {placeable && <PlaceChoice on={on} place={place} choose={setPlace} />}
          {conditional.map(({ bot: { id, name }, byLead, rule }) => (
            <div key={id} className="reviews-when">
              <p id={ruleId + id}>
                {rule && `${name} reviews only when ${conditionOf(rule)}. `}
                {byLead &&
                  `${name} reviews only if the Chief of Staff says that it is needed.`}
              </p>
              <label className="related-option">
                <input
                  type="checkbox"
                  aria-describedby={ruleId + id}
                  checked={always.includes(id)}
                  onChange={(e) => wantAlways(id, e.target.checked)}
                />
                Always for this {work}
              </label>
            </div>
          ))}
          {byDucky && (
            <>
              <label className="related-option">
                <input
                  type="checkbox"
                  checked={byYou}
                  onChange={(e) => setByYou(e.target.checked)}
                />
                I merge this one myself
              </label>
              {!byYou && (
                <p>
                  Ducky merges it after the answer Merge of the final check.
                  Nobody else looks at it before.
                </p>
              )}
            </>
          )}
          {onlyByYou && (
            <p>
              Only you merge the {accepted}, because every later agent reads{" "}
              {accepted === "cleanup" ? "its rule" : "them"}.
            </p>
          )}
          {!team.review && (
            <p>
              Nobody reviews.{" "}
              {team.final ? "The final check starts" : `The ${work} is ready`}{" "}
              once{" "}
              {stays ? "the work is committed" : "its pull request is open"}.
            </p>
          )}
          {withoutDesign.length > 0 && (
            <p>
              {namesOf(withoutDesign)} {withoutDesign.length > 1 ? "are" : "is"}{" "}
              left out, because this {work} has no design.
            </p>
          )}
          {withDesign.length > 0 && (
            <p>
              {namesOf(withDesign)}{" "}
              {withDesign.length > 1 ? "review" : "reviews"} only if you approve
              the design.
            </p>
          )}
          {team.conflicts && (
            <p className="solver">
              <Round picture={by(team.conflicts).picture} />
              <span>
                <b>{by(team.conflicts).name}</b> helps if there are conflicts.
              </span>
            </p>
          )}
          {quiet.length > 0 && (
            <p>
              {namesOf(quiet)} {quiet.length > 1 ? "do" : "does"} not post on{" "}
              {codeName()}.
            </p>
          )}
          {posting && <CommenterNote {...commenting} short />}
          {start.isFetching ? (
            <small role="status">Reading the default branch…</small>
          ) : (
            start.isError && (
              <p role="alert">
                {start.error.message}{" "}
                <button
                  className="inline-action"
                  onClick={() => start.refetch()}
                >
                  Retry
                </button>
              </p>
            )
          )}
          {data.plans?.paused && (
            <p className="waiting">
              Planned starts are paused, so the team waits.{" "}
              <button className="inline-action" onClick={() => go("Agents")}>
                Open Agents
              </button>
            </p>
          )}
        </>
      )}
    </section>
  );
}

export const Step = ({ who, children }: { who: Mate; children: ReactNode }) => (
  <li>
    <span className="member">
      <Round picture={who.picture}>
        <User />
      </Round>
      <b>{who.name}</b>
    </span>
    <small>{children}</small>
  </li>
);

// One that is left out stays there, so that a click brings it back.
const Choice = ({
  legend,
  bots,
  wanted,
  want,
}: {
  legend: string;
  bots: Bot[];
} & Pick<ReturnType<typeof useNextSteps>, "wanted" | "want">) => (
  <fieldset>
    <legend className="sr-only">{legend}</legend>
    {bots.map((bot) => (
      <label key={bot.id} className="member">
        <input
          type="checkbox"
          checked={wanted.includes(bot)}
          onChange={(e) => want(bot.id, e.target.checked)}
        />
        <Round picture={bot.picture} />
        <span className="named-bot">
          <b>{bot.name}</b>
          <BesideName bot={bot} />
        </span>
        <span className="mark" aria-hidden>
          {wanted.includes(bot) ? <Check /> : <X />}
        </span>
      </label>
    ))}
  </fieldset>
);
