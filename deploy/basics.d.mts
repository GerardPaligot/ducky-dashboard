// Writes a private file. The old one stays until the new one is complete.
export function writeFile(
  file: string,
  text: string,
  check?: (draft: string) => void,
): void;
