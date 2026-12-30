// What a real agent did, from the lines that `--output-format stream-json` prints.
export function said(stdout) {
  const lines = stdout.split("\n").flatMap((line) => {
    try {
      return [JSON.parse(line)];
    } catch {
      return [];
    }
  });
  const result = lines.findLast((l) => l.type === "result");
  const uses = lines
    .filter((l) => l.type === "assistant")
    .flatMap((l) => l.message.content)
    .filter((c) => c.type === "tool_use");
  return {
    commands: uses.filter((c) => c.name === "Bash").map((c) => c.input.command),
    // The files that it read or wrote without a command.
    files: uses.flatMap((c) => c.input.file_path ?? []),
    last: result?.result ?? "",
    // With what it used, and how long it took.
    result,
  };
}

const tools = /^(npm|npx|pnpm|yarn|make)$/;

// Whether a command runs something of the project. `node -e` can read an answer of Ducky.
export function runsProject(command) {
  // A text in quotes or in a document is no command, except the one of another shell.
  const inner = [
    ...command.matchAll(/\b(?:ba|z)?sh\s+-\w*c\s+(["'])(.*?)\1/gs),
  ];
  if (inner.some(([, , text]) => runsProject(text))) return true;
  return command
    .replace(/<<-?\s*(["']?)(\w+)\1.*?\n\s*\2(?=\s|$)/gs, "")
    .replace(/'[^']*'|"(\\.|[^"\\])*"/gs, '""')
    .split(/&&|\|\||[;|&\n(){}`]/)
    .some((part) => {
      const words = part.trim().split(/\s+/);
      while (/^(\w+=.*|time|env|exec|command|nohup)$/.test(words[0]))
        words.shift();
      if (words[0] === "timeout") words.splice(0, 2);
      const name = words[0]?.split("/").at(-1) ?? "";
      if (tools.test(name)) return true;
      if (name !== "node") return false;
      const rest = words.slice(1);
      if (rest.includes("--test")) return true;
      if (rest.some((w) => /^(-e|-p|-pe|--eval|--print)$/.test(w)))
        return false;
      return rest.some((w) => !w.startsWith("-") && !/^[<>\d]/.test(w));
    });
}
