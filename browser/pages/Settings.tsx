import { SlidersHorizontal } from "lucide-react";
import { MacLimit } from "../components/Limits.tsx";
import { useLimitChange } from "../lib/limits.ts";
import { type View } from "../lib/view.ts";

const Settings = () => <MacLimit change={useLimitChange()} />;

export const settings: View<"Settings"> = {
  name: "Settings",
  icon: SlidersHorizontal,
  hasAddress: true,
  Content: Settings,
};
