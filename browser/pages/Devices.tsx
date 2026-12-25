import { MonitorSmartphone } from "lucide-react";
import { Devices as PairedDevices } from "../components/Devices.tsx";
import { Notifications } from "../components/Notifications.tsx";
import { demoMode, remote } from "../lib/connection.ts";
import { type View } from "../lib/view.ts";

function Devices() {
  if (remote)
    return (
      <>
        <Notifications />
        <p className="muted mt-6">
          You can pair or remove devices only in Ducky on your Mac.
        </p>
      </>
    );
  return (
    <>
      <PairedDevices />
      {demoMode && (
        <div className="mt-6">
          <Notifications />
        </div>
      )}
    </>
  );
}

export const devices: View<"Devices"> = {
  name: "Devices",
  icon: MonitorSmartphone,
  hasAddress: true,
  noRun: true,
  Content: Devices,
};
