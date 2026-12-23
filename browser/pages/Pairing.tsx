import { useMutation } from "@tanstack/react-query";
import { KeyRound, MonitorPause } from "lucide-react";
import { type ReactNode, useState } from "react";
import { createPortal } from "react-dom";
import { save } from "../lib/connection.ts";

function Screen({ children }: { children: ReactNode }) {
  return <div className="full-screen">{children}</div>;
}

// Covers the page rather than replacing it, so a form being filled in survives.
export function Offline() {
  return createPortal(
    <Screen>
      <div role="alert">
        <MonitorPause />
        <h1>Your Mac is offline</h1>
        <p>
          It may be asleep or disconnected. Ducky comes back on its own when
          your Mac does.
        </p>
      </div>
    </Screen>,
    document.body,
  );
}

export function PairDevice({ paired }: { paired: () => void }) {
  const [key, setKey] = useState("");
  const pair = useMutation({
    mutationFn: () => save("/api/pair", undefined, { key }),
    onSuccess: paired,
  });
  return (
    <Screen>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          pair.mutate();
        }}
      >
        <KeyRound />
        <h1>Pair this device</h1>
        <p>
          On your Mac, open Ducky, go to Settings and choose Pair a device. You
          only do this once per device.
        </p>
        <input
          aria-label="Pairing key"
          placeholder="XXXXX-XXXXX"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          autoFocus
          maxLength={20}
          value={key}
          onChange={(event) => setKey(event.target.value)}
        />
        <button className="primary" disabled={!key.trim() || pair.isPending}>
          {pair.isPending ? "Pairing…" : "Pair device"}
        </button>
        {pair.isError && (
          <p role="alert" className="failed">
            {pair.error.message}
          </p>
        )}
      </form>
    </Screen>
  );
}
