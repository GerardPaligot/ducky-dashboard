import { useEffect, useRef } from "react";

// Says if a dialog closed while its request ran, because a notification or the Back
// button changed the page. What it does next must not open something over that page.
export function useGone() {
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
    };
  }, []);
  return gone;
}
