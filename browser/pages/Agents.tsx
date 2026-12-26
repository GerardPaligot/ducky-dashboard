import { Bot } from "lucide-react";
import { useState } from "react";
import {
  OrchestratorSelect,
  defaultOrchestrator,
  saveDefaultOrchestrator,
} from "../components/OrchestratorSelect.tsx";
import { PlanSwitch } from "../components/Plans.tsx";
import { useDucky } from "../lib/ducky.ts";
import { type View } from "../lib/view.ts";
import { orchestratorId } from "../../shared/schema/tools.ts";

function Agents() {
  const { data } = useDucky();
  const [preferred, setPreferred] = useState(defaultOrchestrator);
  return (
    <>
      <div className="panel default-orchestrator">
        <OrchestratorSelect
          label="Default orchestrator"
          options={orchestratorId.options}
          value={preferred}
          onChange={(value) => {
            setPreferred(value);
            saveDefaultOrchestrator(value);
          }}
        />
        <small>
          A form starts with this tool when it knows the project. This browser
          keeps the choice.
        </small>
      </div>
      {data.plans && <PlanSwitch paused={data.plans.paused} />}
    </>
  );
}

export const agents: View<"Agents"> = {
  name: "Agents",
  icon: Bot,
  group: "Configuration",
  hasAddress: true,
  Content: Agents,
};
