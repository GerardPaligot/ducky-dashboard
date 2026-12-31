import { Plus, Users } from "lucide-react";
import { useEffect } from "react";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { TeamCard } from "../components/TeamCard.tsx";
import { TeamPage } from "../components/TeamPage.tsx";
import { AllProjects } from "../components/TeamProjects.tsx";
import { useDucky } from "../lib/ducky.ts";
import { teamRoute } from "../lib/navigation.ts";
import { type View } from "../lib/view.ts";

// The one that the address names. It can be gone, and then the page has its list.
const teamOnScreen = ({ teams }: Snapshot) => {
  const id = teamRoute();
  return teams?.find((t) => t.id === id);
};

function Teams() {
  const { data, show } = useDucky();
  const { teams = [] } = data;
  const team = teamOnScreen(data);
  useEffect(() => {
    if (team) document.querySelector("main")?.scrollTo(0, 0);
  }, [team?.id]);
  if (team) return <TeamPage key={team.id} team={team} />;
  return (
    <>
      <p>
        Each team has its bots and its workflow. A change of a team changes only
        the projects that follow it. Nothing starts from this page.
      </p>
      <section aria-label="Teams">
        <h2>
          Teams<code>{teams.length}</code>
          <button
            className="secondary ml-auto"
            onClick={() => show({ kind: "newTeam" })}
          >
            <Plus />
            New team
          </button>
        </h2>
        {teams.length ? (
          <ul className="team-cards">
            {teams.map((one) => (
              <TeamCard key={one.id} team={one} />
            ))}
          </ul>
        ) : (
          <p>There is no team yet.</p>
        )}
      </section>
      <AllProjects />
    </>
  );
}

export const teams: View<"Teams"> = {
  name: "Teams",
  icon: Users,
  hasAddress: true,
  title: (data) => teamOnScreen(data)?.name,
  Content: Teams,
};
