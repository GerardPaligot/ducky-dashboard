import { Dialog } from "@base-ui/react/dialog";
import { BotForm } from "../components/BotForm.tsx";
import { useDucky } from "../lib/ducky.ts";
import { type Popup } from "../lib/popup.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { type ProfileId } from "../../shared/schema/profiles.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";

type Props = {
  project: DuckyProject;
  // Absent for a new one.
  bot?: Bot;
  job?: ProfileId;
};

function EditBot({ project, bot, job }: Props) {
  const { finish, report, show } = useDucky();
  return (
    <>
      <Dialog.Title>{bot ? "Change " + bot.name : "New bot"}</Dialog.Title>
      <BotForm
        project={project}
        bot={bot}
        job={job}
        saved={() => {
          finish();
          report(bot ? "Bot saved" : "Bot created");
        }}
        cancel={() => show()}
      />
    </>
  );
}

export const editBot: Popup<Props> = {
  className: "project-form launch-form",
  Content: EditBot,
};
