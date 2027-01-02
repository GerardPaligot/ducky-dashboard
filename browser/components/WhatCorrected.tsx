import { settingNames } from "../../shared/setting-names.ts";
import { ClickNote } from "./ClickNotes.tsx";
import { correctsNames } from "../../shared/finding-kinds.ts";
import { reviewPlaceOf } from "../../shared/local.ts";
import { type Corrects } from "../../shared/schema/finding-kinds.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { useDucky } from "../lib/ducky.ts";
import { useWorkflowChange } from "../lib/workflows.ts";
import { Choose } from "./Choose.tsx";
import { Explain } from "./Explain.tsx";

const options = (Object.keys(correctsNames) as Corrects[]).map((value) => ({
  value,
  name: correctsNames[value],
}));

// Which findings the author gets without a click of the owner.
export function WhatCorrected({ project }: { project: DuckyProject }) {
  const { data } = useDucky();
  const { act } = useWorkflowChange();
  const form = "corrects " + project.sourceId;
  const { corrects = "all", ...place } = reviewPlaceOf(
    data.workflows?.places,
    project.sourceId,
  );
  return (
    <>
      <Choose
        name={settingNames.corrects}
        explain={<Explain of="corrects" />}
        options={options}
        value={corrects}
        choose={(value) => {
          // Nothing is stored for the usual choice.
          const bugs = value === "bugs" && { corrects: value };
          act({ type: "place", ...place, ...bugs }, form);
        }}
      />
      <ClickNote form={form} />
    </>
  );
}
