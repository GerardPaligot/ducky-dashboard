import { useEffect, useState } from "react";

const minute = 60_000;

// Says how old the page is, once Ducky did not refresh for more than a minute.
export function Age({
  readAt,
  checking,
}: {
  readAt: number;
  // The page is from before the restart of Ducky.
  checking?: boolean;
}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(timer);
  }, []);
  // A new answer can come between two ticks.
  const age = Math.max(now, readAt) - readAt;
  if (checking)
    return (
      <p className="muted" role="status">
        Checking what changed
      </p>
    );
  if (age <= minute) return null;
  const minutes = Math.floor(age / minute);
  const [count, unit] =
    minutes < 60 ? [minutes, "minute"] : [Math.floor(minutes / 60), "hour"];
  return (
    <p className="muted" role="status">
      This data is {count} {unit}
      {count === 1 ? "" : "s"} old.
    </p>
  );
}
