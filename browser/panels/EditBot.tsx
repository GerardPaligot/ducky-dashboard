import { Dialog } from "@base-ui/react/dialog";
import { BotForm } from "../components/BotForm.tsx";
import { useDucky } from "../lib/ducky.ts";
import { type Popup } from "../lib/popup.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { type KindId } from "../../shared/schema/kinds.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";

type Props = {
  project: DuckyProject;
  // Absent for a new one.
  bot?: Bot;
  // The kinds to choose from.
  kinds?: KindId[];
  // A lesson of its team to add.
  lesson?: { id: string; text: string };
};

function EditBot({ project, bot, kinds, lesson }: Props) {
  const { finish, report, show } = useDucky();
  return (
    <>
      <Dialog.Title>{bot ? "Change " + bot.name : "New bot"}</Dialog.Title>
      <BotForm
        project={project}
        bot={bot}
        kinds={kinds}
        lesson={lesson}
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
