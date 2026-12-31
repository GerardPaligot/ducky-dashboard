import { Fragment, type CSSProperties } from "react";
import { profileOf } from "../../shared/schema/profiles.ts";
import { useDucky } from "../lib/ducky.ts";
import {
  lengthText,
  scaleOf,
  spokenText,
  timeOf,
  timesOf,
  usualText,
  waitText,
  type About,
  type StepTime,
  type WorkTime,
} from "../../shared/state/step-time.ts";
import { Explain } from "./Explain.tsx";
import { useNow } from "./useNow.ts";

const part = (ms: number, scale: number) =>
  Math.min(100, (ms / scale) * 100) + "%";

function Bar({
  time: { ms, usual },
  scale,
}: {
  time: WorkTime;
  scale: number;
}) {
  const zone = usual && {
    "--from": part(usual.from, scale),
    "--to": part(usual.to, scale),
  };
  return (
    <span className="time-bar">
      {zone && <i className="usual" style={zone as CSSProperties} />}
      <i className="so-far" style={{ width: part(ms, scale) }} />
    </span>
  );
}

// Only parts of a line, because a row is a button.
function Time({
  time,
  scale,
  now,
  name,
}: {
  time: StepTime;
  scale: number;
  now: number;
  // Who works, when several do. Only a screen reader gets it here.
  name?: string;
}) {
  if (time.kind === "wait")
    return (
      <span className={"step-time" + (time.you ? " waiting" : "")}>
        <b>{waitText(time, now)}</b>
      </span>
    );
  const { late, ms, usual, use } = time;
  return (
    <span className={"step-time" + (late ? " waiting" : "")}>
      <span className="sr-only">
        {(name ? name + ". " : "") + spokenText(time, profileOf(use).use)}
      </span>
      <Bar time={time} scale={scale} />
      <b aria-hidden>{lengthText(ms)}</b>
      {usual && (
        <small aria-hidden>
          {usualText(usual)}
          {late && " · Longer than usual"}
        </small>
      )}
    </span>
  );
}

// The time of the present step of a task, in a list whose bars have the same scale.
export function RowTime({ about, scale }: { about: About; scale: number }) {
  const { data } = useDucky();
  const now = useNow();
  const time = timeOf(about, data, now);
  return time ? <Time {...{ time, scale, now }} /> : null;
}

// The same in the card of a task, with each agent at work.
export function CardTimes({ about }: { about: About }) {
  const { data } = useDucky();
  const now = useNow();
  const times = timesOf(about, data, now);
  const works = times.filter((t) => t.kind === "work");
  if (!times.length) return null;
  const nameOf = ({ botId, use }: WorkTime) =>
    data.bots?.find((b) => b.id === botId)?.name ?? profileOf(use).use;
  return (
    <div className="card-times">
      {times.map((time) => {
        const name =
          time.kind === "work" && works.length > 1 ? nameOf(time) : undefined;
        return (
          <Fragment key={time.kind === "work" ? time.id : time.kind}>
            {name && (
              <span className="time-name" aria-hidden>
                {name}
              </span>
            )}
            <div>
              <Time {...{ time, now, name, scale: scaleOf([about], data) }} />
              {time === works[0] && <Explain of="usual" />}
            </div>
          </Fragment>
        );
      })}
    </div>
  );
}
