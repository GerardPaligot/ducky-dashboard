// Puts what only the agent gets in the blanks of its prompt, when it starts.
export const fillWith =
  (blanks: { address: string; key: string }) =>
  (prompt: string, address: string, key: string) =>
    prompt
      .replaceAll(blanks.address, () => address)
      .replaceAll(blanks.key, () => key);
