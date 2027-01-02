// Puts what only the agent gets in the blanks of its prompt, when it starts.
export const fillWith =
  (blanks: { key: string }) => (prompt: string, key: string) =>
    prompt.replaceAll(blanks.key, () => key);
