import { ChevronRight, Plus, Users } from "lucide-react";
import { botsOf } from "../../shared/bots.ts";
import { teamId } from "../../shared/schema/team.ts";
import { ProjectBots } from "../components/ProjectBots.tsx";
import { ProjectWorkflow } from "../components/ProjectWorkflow.tsx";
import { useDucky } from "../lib/ducky.ts";
import { myTeam, teamCopies } from "../lib/team.ts";
import { type View } from "../lib/view.ts";

function Team() {
  const { data } = useDucky();
  if (!botsOf(data.bots, teamId).length) return <NoTeam />;
  return (
    <>
      <p>
        A new project can start with a copy of these bots, their workflow and
        the number of reviewers. {teamCopies} Nothing starts from this page.
      </p>
      <ProjectBots project={myTeam} />
      <ProjectWorkflow project={myTeam} showBots={() => {}} />
    </>
  );
}

function NoTeam() {
  const { data, show } = useDucky();
  const projects = (data.sources ?? []).flatMap((source) => {
    const { length } = botsOf(data.bots, source.id);
    return length ? [{ source, length }] : [];
  });
  return (
    <>
      <div className="empty panel">
        <p>
          Set up your usual bots and your usual workflow once. A new project can
          then start with a copy, which you change there as you want.{" "}
          {teamCopies}
        </p>
        <button
          className="primary mx-auto mt-3"
          onClick={() => show({ kind: "editBot", project: myTeam })}
        >
          <Plus />
          New bot
        </button>
      </div>
      {projects.length > 0 && (
        <section>
          <h2>Or start with the bots of a project</h2>
          <div className="panel">
            {projects.map(({ source, length }) => (
              <button
                key={source.id}
                className="row"
                onClick={() => show({ kind: "asTeam", source })}
              >
                <b>{source.name}</b>
                <small>
                  {length} {length === 1 ? "bot" : "bots"}
                </small>
                <ChevronRight />
              </button>
            ))}
          </div>
        </section>
      )}
    </>
  );
}

export const team: View<"My team"> = {
  name: "My team",
  icon: Users,
  hasAddress: true,
  Content: Team,
};
