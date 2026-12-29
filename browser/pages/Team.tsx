import { ChevronRight, Plus, Users } from "lucide-react";
import { choiceOf } from "../../shared/blocked.ts";
import { botsOf } from "../../shared/bots.ts";
import { teamId } from "../../shared/schema/team.ts";
import { teamName } from "../../shared/team.ts";
import { Explain } from "../components/Explain.tsx";
import { ProjectBots } from "../components/ProjectBots.tsx";
import { ProjectWorkflow } from "../components/ProjectWorkflow.tsx";
import { TeamProjects } from "../components/TeamProjects.tsx";
import { WhoAnswers } from "../components/WhoAnswers.tsx";
import { useDucky } from "../lib/ducky.ts";
import { myTeam } from "../lib/team.ts";
import { type View } from "../lib/view.ts";

function Team() {
  const { data } = useDucky();
  const hasTeam = botsOf(data.bots, teamId).length > 0;
  return (
    <>
      {hasTeam ? (
        <>
          <p>
            Your usual bots and your usual workflow. When you change them, the
            projects that follow {teamName} change too, after you confirm it.
            Nothing starts from this page.
          </p>
          <ProjectBots project={myTeam} />
          <ProjectWorkflow project={myTeam} />
        </>
      ) : (
        <>
          <NoTeam />
          {/* The choice stays when the last bot goes away, and so does the way back. */}
          {choiceOf(data.workflows?.answering, teamId) === "lead" && (
            <section>
              <span className="name-about">
                <h2>Blocked agent</h2>
                <Explain of="teamBlocked" />
              </span>
              <div className="panel line-content alone">
                <WhoAnswers project={myTeam} />
              </div>
            </section>
          )}
        </>
      )}
      <TeamProjects />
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
          Set up your usual bots and your usual workflow once. Your projects can
          then follow {teamName}, so one change here changes all of them.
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
