import {
  Command,
  Moon,
  PanelLeft,
  PanelRight,
  RefreshCw,
  Search,
  Sun,
} from "lucide-react";
import { useEffect, useState } from "react";
import { demoMode } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { updateLabel } from "../lib/update.ts";
import { Status } from "./ui.tsx";

// How fresh the page is.
function State({ failed, loading }: { failed: boolean; loading: boolean }) {
  const { errors } = useDucky().data;
  const [tone, label] = demoMode
    ? ["waiting", "Demo"]
    : failed
      ? ["failed", "Offline"]
      : loading
        ? ["waiting", "Syncing"]
        : Object.keys(errors).length
          ? ["waiting", "Partial"]
          : ["passed", "Live"];
  return <Status tone={tone}>{label}</Status>;
}

function UpdateButton() {
  const { go, update } = useDucky();
  const label = updateLabel(update.status);
  if (!label) return null;
  return (
    <button className="secondary" onClick={() => go("Updates")}>
      {label}
    </button>
  );
}

function Theme() {
  const [light, setLight] = useState(localStorage.getItem("theme") === "light");
  useEffect(() => {
    document.documentElement.dataset.theme = light ? "light" : "dark";
    localStorage.setItem("theme", light ? "light" : "dark");
  }, [light]);
  return (
    <button
      title={light ? "Dark mode" : "Light mode"}
      aria-label={light ? "Dark mode" : "Light mode"}
      onClick={() => setLight(!light)}
    >
      {light ? <Moon /> : <Sun />}
    </button>
  );
}

export function Header({
  failed,
  loading,
  refreshing,
  refresh,
  toggleSidebar,
  toggleActivity,
}: {
  failed: boolean;
  loading: boolean;
  refreshing: boolean;
  refresh: () => void;
  toggleSidebar: () => void;
  toggleActivity: () => void;
}) {
  const { show } = useDucky();
  return (
    <header>
      <button
        title="Toggle sidebar"
        aria-label="Toggle sidebar"
        onClick={toggleSidebar}
      >
        <PanelLeft />
      </button>
      <button
        className="search"
        aria-label="Search"
        onClick={() => show({ kind: "search" })}
      >
        <Search />
        <span>Search tasks, agents, PRs…</span>
        <kbd>
          <Command />K
        </kbd>
      </button>
      <div className="ml-auto flex items-center gap-1">
        <State failed={failed} loading={loading} />
        <UpdateButton />
        {!demoMode && (
          <button aria-label="Refresh" disabled={refreshing} onClick={refresh}>
            <RefreshCw className={refreshing ? "animate-spin" : ""} />
          </button>
        )}
        <Theme />
        <button
          className="feed-toggle"
          title="Toggle activity"
          aria-label="Toggle activity"
          onClick={toggleActivity}
        >
          <PanelRight />
        </button>
      </div>
    </header>
  );
}
