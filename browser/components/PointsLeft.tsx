import { type PointsLeft } from "../../shared/schema/points.ts";
import { useDucky } from "../lib/ducky.ts";
import { againAt, clock } from "../lib/points.ts";

const points = (count: number) => count.toLocaleString("en-US");

function why({ left, limit }: PointsLeft) {
  return left !== undefined && limit !== undefined
    ? `, because ${points(left)} of its ${points(limit)} points are left for this hour`
    : "";
}

function textOf(use: PointsLeft) {
  const until = use.until ? ` until ${clock(use.until)}` : " for now";
  switch (use.level) {
    case "normal":
      return;
    case "saving":
      return `Ducky reads ${use.service} less often${until}${why(use)}. Workflows, plans and merges go on as usual.`;
    case "reserve":
      return `Ducky reads ${use.service} only for workflows, plans, merges and your clicks${until}${why(use)}. The rest stays for your agents.`;
    case "reached":
      return `The limit of ${use.service} is reached. ${againAt(use)} Workflows and plans wait for it, and go on by themselves.`;
  }
}

// Not a problem to solve, so it does not look like one.
export const PointsNotice = ({ all = [] }: { all?: PointsLeft[] }) =>
  all.map((use) => {
    const text = textOf(use);
    return (
      text && (
        <p key={use.service} className="muted" role="status">
          {text}
        </p>
      )
    );
  });

export const PointsSettings = () =>
  useDucky().data.points?.map(({ left, limit, service, until, used }) => (
    <section key={service}>
      <h2>{service}</h2>
      <div className="panel setting">
        {left === undefined || limit === undefined ? (
          <p>
            {service} did not say yet how many points are left for this hour.
          </p>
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
          Every request to {service} costs points of your account. When few are
          left, Ducky reads {service} less often and keeps them for your agents
          and workflows.
        </small>
      </div>
    </section>
  ));
