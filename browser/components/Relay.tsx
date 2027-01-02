import { settingNames } from "../../shared/setting-names.ts";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Copy } from "lucide-react";
import { useState } from "react";
import { relayAnswer, type RelayAnswer } from "../../shared/schema/relay.ts";
import { read, remote, send } from "../lib/connection.ts";
import { useCopy } from "../lib/copy.ts";
import { helps, isNew, kinds, states } from "../lib/relay.ts";
import { since } from "../../shared/state/work.ts";
import { Explain } from "./Explain.tsx";
import { Status } from "./ui.tsx";

// Without one, nothing changes by itself.
const hasRelay = ({ state }: RelayAnswer) =>
  state !== "off" && state !== "unreadable";

type Pairing = RelayAnswer["pairings"][number];

function Paired({
  pairing: { id, name, kind, pairedAt, lastAt, isHere },
  remove,
  off,
}: {
  pairing: Pairing;
  remove: (id: string) => void;
  off: boolean;
}) {
  const last = lastAt ? `Last there ${since(lastAt)}` : "Never there yet";
  return (
    <li className="row device">
      <span>
        <b>{name}</b> {isNew(pairedAt) && <code>New</code>}
        <small>
          {kinds[kind]} · {isHere ? "Here now" : last}
        </small>
      </span>
      <button
        className="secondary"
        aria-label={"Remove " + name}
        disabled={off}
        onClick={() => remove(id)}
      >
        Remove
      </button>
    </li>
  );
}

function RelayCard({
  relay,
  turnOff,
  off,
}: {
  relay: RelayAnswer;
  turnOff: () => void;
  off: boolean;
}) {
  const copy = useCopy("The line for the relay is copied.");
  const { state, reason, allow, url } = relay;
  const { tone, label } = states[state];
  return (
    <div className="setting computer relay">
      <div className="line">
        <b>{url}</b>
        <Status tone={tone}>
          {label}
          {relay.since && state !== "connecting" && (
            <> · since {since(relay.since)}</>
          )}
        </Status>
      </div>
      {state === "away" && reason && (
        <small role="status">{helps[reason]}</small>
      )}
      {state === "away" && reason === "refused" && (
        <div className="relay-line">
          <code>{allow}</code>
          <button className="secondary" onClick={() => copy(allow)}>
            <Copy />
            Copy the line
          </button>
        </div>
      )}
      <div className="flex justify-end mt-4">
        <button className="secondary" disabled={off} onClick={turnOff}>
          Turn off
        </button>
      </div>
    </div>
  );
}

function ChooseRelay({
  use,
  off,
}: {
  use: (url: string) => void;
  off: boolean;
}) {
  const [url, setUrl] = useState("");
  return (
    <form
      className="setting computer"
      onSubmit={(e) => {
        e.preventDefault();
        use(url.trim().replace(/\/$/, ""));
      }}
    >
      <label>
        {settingNames.relay}
        <input
          value={url}
          placeholder="https://relay.example.com"
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          onChange={(e) => setUrl(e.target.value)}
        />
      </label>
      <div className="flex justify-end mt-4">
        <button className="primary" disabled={off || !url.trim()}>
          Use this relay
        </button>
      </div>
    </form>
  );
}

function Content() {
  const { data, isFetched, refetch } = useQuery({
    queryKey: ["relay"],
    queryFn: ({ signal }) => read("/api/relay", relayAnswer, { signal }),
    // Only this page turns it on, and its file is read once, at the start of Ducky.
    refetchInterval: ({ state: { data } }) =>
      data && !hasRelay(data) ? false : 5000,
  });
  const use = useMutation({
    mutationFn: (url: string | null) => send("/api/relay", { url }),
    onSettled: () => refetch(),
  });
  const remove = useMutation({
    mutationFn: (id: string) => send("/api/relay/remove", { id }),
    onSettled: () => refetch(),
  });
  if (!data)
    return isFetched ? (
      <p role="alert" className="failed">
        Cannot read the relay. This page tries again every few seconds.
      </p>
    ) : (
      <p className="muted">Reading the relay…</p>
    );
  const failure = use.error ?? remove.error;
  const { state, pairings } = data;
  return (
    <>
      {state === "unreadable" ? (
        <p role="alert" className="failed">
          Ducky cannot read its file of the relay, so it is off. The user guide
          says what to do.
        </p>
      ) : state === "off" ? (
        <>
          <p className="muted">
            No relay. Your computers reach Ducky as before.
          </p>
          <div className="panel computers">
            <ChooseRelay use={use.mutate} off={use.isPending} />
          </div>
        </>
      ) : (
        <div className="panel computers">
          <RelayCard
            relay={data}
            turnOff={() => use.mutate(null)}
            off={use.isPending}
          />
        </div>
      )}
      {failure && (
        <p role="alert" className="failed">
          {failure.message}
        </p>
      )}
      {(pairings.length > 0 || hasRelay(data)) && (
        <ul className="panel relay-paired" aria-label="Paired computers">
          {pairings.map((pairing) => (
            <Paired
              key={pairing.id}
              {...{ pairing, remove: remove.mutate, off: remove.isPending }}
            />
          ))}
          {!pairings.length && <li className="empty">No paired computers.</li>}
        </ul>
      )}
    </>
  );
}

// The relay, and the computers that reach Ducky through it.
export const Relay = () => (
  <section>
    <div className="name-about">
      <h2>Relay</h2>
      <Explain of="relay" />
    </div>
    {remote ? (
      <p className="muted">
        You can manage the relay only in Ducky on your Mac.
      </p>
    ) : (
      <Content />
    )}
  </section>
);
