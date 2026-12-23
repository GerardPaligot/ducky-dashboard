import { useState } from "react";

export function useFilter() {
  const [query, setQuery] = useState("");
  const matches = (s: string) =>
    s.toLowerCase().includes(query.trim().toLowerCase());
  const input = (
    <input
      type="search"
      placeholder="Filter…"
      aria-label="Filter"
      value={query}
      onChange={(e) => setQuery(e.target.value)}
    />
  );
  return { query, setQuery, matches, input };
}
