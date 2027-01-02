export type Service = {
  label: string; // "local.ducky.server"
  args: string[]; // the program first, with its whole path
  cwd: string;
  env: Record<string, string | undefined>;
  log: string; // stdout and stderr, appended
  keep: boolean; // true: starts again when it stops. false: runs once
  whole?: boolean; // a stop ends all that it started. Only Linux has to know
};
export type Known = {
  args: string[];
  cwd?: string;
  env: Record<string, string>;
  log?: string;
};
export type State = { pid?: number; env?: Record<string, string> };
export interface Manager {
  fileOf(label: string): string;
  // Undefined without a file. Throws when nobody can read it.
  read(label: string): Known | undefined;
  write(service: Service): Promise<void>;
  start(label: string): Promise<void>;
  // Works when nothing is loaded. With `atMost`, it ignores a failure and waits no longer.
  stop(label: string, options?: { atMost?: number }): Promise<void>;
  // Undefined when it is not loaded. `env` is the one of the running process.
  state(label: string): Promise<State | undefined>;
  // Removes the file and the start with the computer. Never stops the process.
  forget(label: string): Promise<void>;
  // What the system lacks, as sentences for the owner.
  problems(): Promise<string[]>;
}
export function managerOf(platform: string): Manager | undefined;
export const manager: Manager | undefined;
