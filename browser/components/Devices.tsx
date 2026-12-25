import { useMutation, useQuery } from "@tanstack/react-query";
import { KeyRound } from "lucide-react";
import { save } from "../lib/connection.ts";
import { deviceSettings, pairingKey } from "../../shared/schema/devices.ts";

export function Devices({ csrf }: { csrf: string | undefined }) {
  const settings = useQuery({
    queryKey: ["devices"],
    refetchInterval: 5000,
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/devices", { signal });
      if (!response.ok) throw new Error();
      return deviceSettings.parse(await response.json());
    },
  });
  const offer = useMutation({
    mutationFn: async () =>
      pairingKey.parse(await save("/api/devices/key", csrf, {})),
  });
  const remove = useMutation({
    mutationFn: (id: string) => save("/api/devices/remove", csrf, { id }),
    onSettled: () => settings.refetch(),
  });
  const failure = offer.error ?? remove.error;
  if (!settings.data?.origin) return null;
  const { origin, devices } = settings.data;
  return (
    <>
      <h2 className="mt-6">
        Devices
        <code>{devices.length} paired</code>
      </h2>
      <p className="muted">
        Paired devices can use Ducky at {origin}, including starting agents.
        Remove a device you no longer use or have lost.
      </p>
      <div className="panel">
        {devices.map((device) => (
          <div key={device.id} className="row device">
            <span>
              <b>{device.name}</b>
              <small>Paired {new Date(device.pairedAt).toLocaleString()}</small>
            </span>
            <button
              className="secondary"
              aria-label={"Remove " + device.name}
              disabled={remove.isPending}
              onClick={() => remove.mutate(device.id)}
            >
              Remove
            </button>
          </div>
        ))}
        {!devices.length && <p className="empty">No paired devices.</p>}
      </div>
      {offer.data && (
        <p className="pairing-key" role="status">
          <code>{offer.data.key}</code>
          Enter this key at {origin}. It works once, until{" "}
          {new Date(offer.data.expiresAt).toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
          })}
          .
        </p>
      )}
      {failure && (
        <p role="alert" className="failed">
          {failure.message}
        </p>
      )}
      <div className="flex justify-end mt-4">
        <button
          className="secondary"
          disabled={offer.isPending}
          onClick={() => offer.mutate()}
        >
          <KeyRound />
          {offer.data ? "Create another key" : "Pair a device"}
        </button>
      </div>
    </>
  );
}
