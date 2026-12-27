import { SlidersHorizontal } from "lucide-react";
import { MacLimit } from "../components/Limits.tsx";
import { QuotaSettings } from "../components/Quotas.tsx";
import { useLimitChange } from "../lib/limits.ts";
import { type View } from "../lib/view.ts";

const Settings = () => (
  <>
    <MacLimit change={useLimitChange()} />
    <QuotaSettings />
  </>
);

export const settings: View<"Settings"> = {
  name: "Settings",
  icon: SlidersHorizontal,
  hasAddress: true,
  Content: Settings,
};
