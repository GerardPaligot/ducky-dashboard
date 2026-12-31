import { useId, useState } from "react";
import { harnessName, harnessOf, sameHarness } from "../../shared/harness.ts";
import {
  harnessUse,
  isOwnPlugin,
  type Harness,
} from "../../shared/schema/harness.ts";
import { linkOf } from "../../shared/follow-sync.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { teamId } from "../../shared/schema/team.ts";
import { useDucky } from "../lib/ducky.ts";
import { folderName } from "../lib/follow.ts";
import {
  changedProjects,
  draftOf,
  harnessIn,
  pluginTools,
  useNames,
  usePlugins,
  useSaveHarness,
  type Draft,
  type PluginTool,
} from "../lib/harness.ts";
import { isTeam } from "../lib/team.ts";
import { Choose } from "./Choose.tsx";

type Kind = "same" | Harness["kind"];

const tools = Object.keys(pluginTools) as PluginTool[];

// What the bots of a project or of a team start with: the instructions of Ducky, or a plugin.
export function HarnessSetting({ project }: { project: DuckyProject }) {
  const { data } = useDucky();
  const { sourceId } = project;
  const inTeam = isTeam(project);
  const saved = data.harnesses?.find((h) => h.place === sourceId)?.harness;
  const now = saved ?? harnessOf(sourceId, data);
  const kindNow: Kind = saved || inTeam ? now.kind : "same";
  const [kind, setKind] = useState<Kind>();
  const [draft, setDraft] = useState<Draft>();
  const shown = kind ?? kindNow;
  const text = draft ?? draftOf(now);
  const change = useSaveHarness(sourceId, () => {
    setKind(undefined);
    setDraft(undefined);
  });
  const above = linkOf(data, sourceId)?.team ?? teamId;
  const teamName = data.teams?.find((t) => t.id === above)?.name ?? "My team";
  const next =
    shown === "same"
      ? { harness: null }
      : shown === "ducky"
        ? { harness: { kind: "ducky" as const } }
        : harnessIn(text);
  const wanted = "harness" in next ? next.harness : undefined;
  const isSame =
    wanted === undefined
      ? !draft && shown === kindNow
      : wanted === null
        ? kindNow === "same"
        : kindNow !== "same" && sameHarness(wanted, now);
  const changed =
    wanted === undefined ? [] : changedProjects(data, sourceId, wanted);
  const names = changed.map((id) => folderName(data, id));
  return (
    <section aria-label="Harness">
      <h2>Harness</h2>
      <div className="panel line-content alone harness">
        <p>
          What a bot starts with when it writes the code, designs, challenges or
          improves performance.
        </p>
        <fieldset disabled={change.isPending}>
          <Choose
            name="Harness"
            options={[
              ...(inTeam
                ? []
                : [{ value: "same" as const, name: `Same as ${teamName}` }]),
              { value: "ducky" as const, name: "Ducky's instructions" },
              { value: "custom" as const, name: "Custom" },
            ]}
            value={shown}
            choose={(value) => {
              change.reset();
              setKind(value);
            }}
          />
          {shown === "same" && (
            <small>
              {teamName} says {harnessName(harnessOf(above, data))}.
            </small>
          )}
          {shown === "custom" && <Custom draft={text} change={setDraft} />}
        </fieldset>
        {!isSame && (
          <>
            {"problem" in next ? (
              <p role="alert" className="waiting">
                {next.problem}
              </p>
            ) : (
              <p>
                {names.length
                  ? `This changes ${new Intl.ListFormat("en").format(names)}. ${names.length > 1 ? "Their" : "Its"} planned starts will ask for a new approval.`
                  : "No project changes."}
              </p>
            )}
            <div className="team-buttons">
              <button
                className="secondary"
                disabled={change.isPending}
                onClick={() => {
                  change.reset();
                  setKind(undefined);
                  setDraft(undefined);
                }}
              >
                Cancel
              </button>
              <button
                className="primary"
                disabled={wanted === undefined || change.isPending}
                onClick={() =>
                  wanted !== undefined &&
                  change.mutate({ harness: wanted, named: changed })
                }
              >
                Save the harness
              </button>
            </div>
          </>
        )}
        {change.error && (
          <p role="alert" className="failed">
            {change.error.message}
          </p>
        )}
      </div>
    </section>
  );
}

function Custom({
  draft,
  change,
}: {
  draft: Draft;
  change: (draft: Draft) => void;
}) {
  const { data, error } = usePlugins(true);
  const listOf = (tool: PluginTool) => {
    const found = data?.[tool];
    return found && "plugins" in found
      ? found.plugins.filter(({ name }) => !isOwnPlugin(name))
      : [];
  };
  const problems = [
    ...(error ? [error.message + " You can write a name."] : []),
    ...tools.flatMap((tool) => {
      const found = data?.[tool];
      return found && "problem" in found ? [found.problem] : [];
    }),
  ];
  const skills = [
    ...new Set(
      tools.flatMap(
        (tool) =>
          listOf(tool).find((p) => p.name === draft.plugins[tool])?.skills ??
          [],
      ),
    ),
  ];
  return (
    <>
      <div className="names">
        {tools.map((tool) => (
          <Name
            key={tool}
            label={`Plugin for ${pluginTools[tool]}`}
            names={listOf(tool).map(({ name }) => name)}
            value={draft.plugins[tool]}
            change={(name) =>
              change({ ...draft, plugins: { ...draft.plugins, [tool]: name } })
            }
          />
        ))}
      </div>
      {problems.map((problem) => (
        <small key={problem} className="block waiting">
          {problem}
        </small>
      ))}
      {harnessUse.options.map((id) => {
        const use = draft.uses[id];
        const set = (part: Partial<typeof use>) =>
          change({
            ...draft,
            uses: { ...draft.uses, [id]: { ...use, ...part } },
          });
        return (
          <div
            key={id}
            role="group"
            className="names"
            aria-label={useNames[id]}
          >
            <Name
              label={`Skill for “${useNames[id]}”`}
              names={skills}
              value={use.skill}
              change={(skill) => set({ skill })}
            />
            {use.skill && (
              <label className="name">
                <span>
                  A sentence that goes with it <small>Optional</small>
                </span>
                <input
                  value={use.note}
                  maxLength={300}
                  onChange={(e) => set({ note: e.target.value })}
                />
              </label>
            )}
          </div>
        );
      })}
      <small>
        Both tools use the same names of skills. Without a plugin or a skill, a
        bot has Ducky's instructions.
      </small>
    </>
  );
}

const other = "other name";

// A name of the list, or one that the owner writes.
function Name({
  label,
  names,
  value,
  change,
}: {
  label: string;
  names: string[];
  value: string;
  change: (value: string) => void;
}) {
  const id = useId();
  const [writes, setWrites] = useState(false);
  const own = writes || (!!value && !names.includes(value));
  return (
    <div className="name">
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        value={own ? other : value}
        onChange={({ target }) => {
          setWrites(target.value === other);
          change(target.value === other ? "" : target.value);
        }}
      >
        <option value="">Ducky's instructions</option>
        {names.map((name) => (
          <option key={name}>{name}</option>
        ))}
        <option value={other}>Write another name…</option>
      </select>
      {own && (
        <input
          aria-label={`${label}, another name`}
          value={value}
          maxLength={64}
          onChange={(e) => change(e.target.value.trim())}
        />
      )}
    </div>
  );
}
