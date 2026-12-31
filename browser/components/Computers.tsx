import { useQuery } from "@tanstack/react-query";
import { CircleCheck, CircleX, Plus, RefreshCw } from "lucide-react";
import { useId, useState } from "react";
import {
  computerList,
  computerName,
  isPaired,
  pairingOf,
  sshName,
  toolsOn,
  usedTools,
  withTool,
  type CheckItem,
  type ComputerList,
  type ComputerRequest,
  type UsedTools,
} from "../../shared/schema/computers.ts";
import {
  orchestratorId,
  orchestratorNames,
  type OrchestratorId,
} from "../../shared/schema/tools.ts";
import { useChoices, useClick, useOff } from "../lib/clicking.ts";
import { slowText } from "../../shared/state/computers.ts";
import { read, remote } from "../lib/connection.ts";
import { ClickNote } from "./ClickNotes.tsx";
import { Explain } from "./Explain.tsx";
import { ComputerLimit } from "./Limits.tsx";
import { StandIns } from "./StandIns.tsx";
import { ActButton, Reason, Status } from "./ui.tsx";

type Computer = ComputerList["computers"][number];
type Pairings = ComputerList["pairings"];

const states: Record<Computer["state"], { tone: string; label: string }> = {
  off: { tone: "idle", label: "Off" },
  connecting: { tone: "running", label: "Connecting…" },
  ready: { tone: "passed", label: "Ready" },
  away: { tone: "waiting", label: "Not reachable" },
  missing: { tone: "failed", label: "Something is missing" },
};

const onComputer = (id: string) => ["Computer:" + id];

const useComputers = () =>
  useQuery<ComputerList>({
    queryKey: ["computers"],
    retry: false,
    // A computer that connects says so soon.
    refetchInterval: ({ state }) =>
      state.data?.computers.some((c) => c.state === "connecting")
        ? 3_000
        : 30_000,
    queryFn: ({ signal }) =>
      read("/api/computers", computerList, {
        signal,
        failure: "Cannot read the other computers.",
      }),
  });

// Which agent tools Ducky uses there.
function ToolFields({
  value,
  pairings,
  change,
}: {
  value: UsedTools;
  pairings: Pairings;
  change: (tool: OrchestratorId, use?: string | true) => void;
}) {
  const used = toolsOn(value);
  const paired = pairingOf(value);
  return orchestratorId.options.map((tool) =>
    isPaired(tool) ? (
      <label key={tool}>
        {orchestratorNames[tool]}
        <select
          value={paired ?? ""}
          onChange={(e) => change(tool, e.target.value || undefined)}
        >
          <option value="">
            {paired || pairings.length ? "Not used" : "Not paired"}
          </option>
          {paired && !pairings.some((p) => p.id === paired) && (
            <option value={paired}>Used</option>
          )}
          {pairings.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
    ) : (
      <label key={tool}>
        {orchestratorNames[tool]}
        <input
          type="checkbox"
          role="switch"
          className="switch"
          checked={used.includes(tool)}
          onChange={(e) => change(tool, e.target.checked || undefined)}
        />
      </label>
    ),
  );
}

const Checked = ({ items }: { items: CheckItem[] }) => (
  <ul className="computer-checks" aria-label="Checks">
    {items.map(({ what, ok, help }) => (
      <li key={what} className={ok ? "passed" : "failed"}>
        {ok ? <CircleCheck aria-hidden /> : <CircleX aria-hidden />}
        <span>
          {what}
          <span className="sr-only">{ok ? ", works" : ", does not work"}</span>
          {help && <small>{help}</small>}
        </span>
      </li>
    ))}
  </ul>
);

function ComputerCard({
  computer,
  pairings,
}: {
  computer: Computer;
  pairings: Pairings;
}) {
  const act = useClick();
  const { id, items, name, reason, ssh } = computer;
  // The last choice, before the list has it.
  const last = useChoices("computer").findLast((c) => c.id === id);
  const now = last ?? computer;
  const on = onComputer(id);
  const off = useOff(on);
  const slow = slowText(computer);
  const scope = "computer " + id;
  const { label, tone } = !now.on
    ? states.off
    : states[computer.state === "off" ? "connecting" : computer.state];
  const check = () =>
    void act({
      ...{ kind: "checkComputer", request: { id }, title: name, on },
    });
  function save(change: Partial<ComputerRequest>) {
    const request = {
      ...{ id, name, ssh: ssh!, on: now.on, ...usedTools(now) },
      ...change,
    };
    act({
      ...{ kind: "computer", request, title: name, scope },
      said() {
        // It says at once what is missing there.
        if (request.on) check();
      },
    });
  }
  return (
    <div className="setting computer">
      <div className="line">
        <b>{name}</b>
        <Status tone={tone}>{label}</Status>
        {!remote && (
          <input
            type="checkbox"
            role="switch"
            className="switch"
            aria-label={"Use " + name}
            checked={now.on}
            disabled={!now.on && !toolsOn(now).length}
            onChange={(e) => save({ on: e.target.checked })}
          />
        )}
      </div>
      {slow && now.on && (
        <small className="muted">{slow[0].toUpperCase() + slow.slice(1)}</small>
      )}
      {ssh && <small className="wrap-anywhere">SSH name · {ssh}</small>}
      {reason && now.on && <small className="waiting">{reason}</small>}
      {!remote && !now.on && (
        <small>
          When it is on, agents work there with the files, the accounts and the
          commands of your account on {name}. They get your tasks, and a key for
          their answers to Ducky.
        </small>
      )}
      {!remote && (
        <ToolFields
          value={now}
          pairings={pairings}
          change={(tool, use) => save(withTool({ ...now }, tool, use))}
        />
      )}
      <ComputerLimit id={id} />
      {now.on && computer.state === "ready" && <StandIns id={id} name={name} />}
      {items && now.on && <Checked items={items} />}
      <ClickNote on={[...on, scope]} />
      {!remote && now.on && (
        <div className="flex justify-end mt-4">
          <ActButton
            className="secondary"
            aria-label={"Check again " + name}
            off={off}
            onClick={check}
          >
            <RefreshCw />
            Check again
          </ActButton>
        </div>
      )}
      <Reason>{off}</Reason>
    </div>
  );
}

const adding = ["Computer:new"];

function AddComputer({
  pairings,
  close,
}: {
  pairings: Pairings;
  close: () => void;
}) {
  const act = useClick();
  const off = useOff(adding);
  const about = useId();
  const [name, setName] = useState("");
  const [ssh, setSsh] = useState("");
  const [tools, setTools] = useState<UsedTools>({});
  const request = { name: name.trim(), ssh: ssh.trim(), on: false, ...tools };
  const isReady =
    computerName.safeParse(request.name).success &&
    sshName.safeParse(request.ssh).success &&
    toolsOn(tools).length > 0;
  return (
    <form
      className="setting computer"
      onSubmit={(e) => {
        e.preventDefault();
        if (!isReady || off) return;
        act({
          ...{ kind: "computer", request, title: request.name, on: adding },
          said() {
            close();
            return "Computer added. Turn it on to use it.";
          },
        });
      }}
    >
      <label>
        Name
        <input
          autoFocus
          value={name}
          maxLength={40}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <label>
        SSH name
        <input
          value={ssh}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          aria-describedby={about}
          onChange={(e) => setSsh(e.target.value)}
        />
      </label>
      <small id={about}>
        What you write after “ssh” in Terminal. It must work without a password.
      </small>
      <ToolFields
        value={tools}
        pairings={pairings}
        change={(tool, use) => {
          setTools(withTool(tools, tool, use));
          const pairing = pairings.find((p) => p.id === use);
          if (pairing && !name) setName(pairing.name.slice(0, 40));
        }}
      />
      <ClickNote on={adding} />
      <div className="flex justify-end gap-2 mt-4">
        <button type="button" className="secondary" onClick={close}>
          Cancel
        </button>
        <button className="primary" disabled={!isReady || !!off}>
          Add computer
        </button>
      </div>
      <Reason>{off}</Reason>
    </form>
  );
}

// The other computers where the agents of a project can work.
export function Computers() {
  const { data, error, refetch } = useComputers();
  const [adds, setAdds] = useState<boolean>();
  const { computers = [], pairings = [], problem } = data ?? {};
  return (
    <section>
      <div className="name-about">
        <h2>Computers</h2>
        <Explain of="computers" />
      </div>
      {error && (
        <p role="alert" className="failed">
          {error.message}{" "}
          <button className="inline-action" onClick={() => void refetch()}>
            Retry
          </button>
        </p>
      )}
      {!data ? (
        !error && <p className="muted">Reading the other computers…</p>
      ) : (
        <>
          {(computers.length > 0 || adds) && (
            <div className="panel computers">
              {computers.map((computer) => (
                <ComputerCard key={computer.id} {...{ computer, pairings }} />
              ))}
              {adds && (
                <AddComputer pairings={pairings} close={() => setAdds(false)} />
              )}
            </div>
          )}
          {!computers.length && !adds && (
            <p className="muted">Every agent works on this Mac.</p>
          )}
          {problem && <p className="waiting">{problem}</p>}
          {remote ? (
            <p className="muted">
              You can change the computers only in Ducky on your Mac.
            </p>
          ) : (
            !adds && (
              <div className="flex justify-end mt-4">
                <button
                  className="secondary"
                  // The form had the focus.
                  autoFocus={adds === false}
                  onClick={() => setAdds(true)}
                >
                  <Plus />
                  Add a computer
                </button>
              </div>
            )
          )}
        </>
      )}
    </section>
  );
}
