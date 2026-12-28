import { type GithubUse } from "../../shared/schema/github.ts";
import { useDucky } from "../lib/ducky.ts";
import { againAt, clock } from "../lib/github.ts";

const points = (count: number) => count.toLocaleString("en-US");

function why({ left, limit }: GithubUse) {
  return left !== undefined && limit !== undefined
    ? `, because ${points(left)} of its ${points(limit)} points are left for this hour`
    : "";
}

function textOf(use: GithubUse) {
  const until = use.until ? ` until ${clock(use.until)}` : " for now";
  switch (use.level) {
    case "normal":
      return;
    case "saving":
      return `Ducky reads GitHub less often${until}${why(use)}. Workflows, plans and merges go on as usual.`;
    case "reserve":
      return `Ducky reads GitHub only for workflows, plans, merges and your clicks${until}${why(use)}. The rest stays for your agents.`;
    case "reached":
      return `The limit of GitHub is reached. ${againAt(use)} Workflows and plans wait for it, and go on by themselves.`;
  }
}

// Not a problem to solve, so it does not look like one.
export function GithubNotice({ use }: { use?: GithubUse }) {
  const text = use && textOf(use);
  return (
    text && (
      <p className="muted" role="status">
        {text}
      </p>
    )
  );
}

export function GithubSettings() {
  const { github } = useDucky().data;
  if (!github) return null;
  const { left, limit, until, used } = github;
  return (
    <section>
      <h2>GitHub</h2>
      <div className="panel setting">
        {left === undefined || limit === undefined ? (
          <p>GitHub did not say yet how many points are left for this hour.</p>
        ) : (
          <p>
            <b>
              {points(left)} of {points(limit)} points left
            </b>
            {until && `, until they start again at ${clock(until)}`}
          </p>
        )}
        <small>
          Ducky used about {points(used)} itself in this hour. The rest is what
          your agents and your own commands used.
        </small>
        <small>
          Every request to GitHub costs points of your account. When few are
          left, Ducky reads GitHub less often and keeps them for your agents and
          workflows.
        </small>
      </div>
    </section>
  );
}
