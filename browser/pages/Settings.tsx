import { SlidersHorizontal } from "lucide-react";
import { Computers } from "../components/Computers.tsx";
import { MacLimit } from "../components/Limits.tsx";
import { PointsSettings } from "../components/PointsLeft.tsx";
import { QuotaSettings } from "../components/Quotas.tsx";
import { Relay } from "../components/Relay.tsx";
import { type View } from "../lib/view.ts";

const Settings = () => (
  <>
    <MacLimit />
    <Computers />
    <Relay />
    <QuotaSettings />
    <PointsSettings />
  </>
);

export const settings: View<"Settings"> = {
  name: "Settings",
  icon: SlidersHorizontal,
  hasAddress: true,
  Content: Settings,
};
