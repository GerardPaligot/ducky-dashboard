// A version is the whole path of its folder.
export function hasDevicesSocket(version: string): boolean;
// What follows `127.0.0.1:4180:` in the option -R of SSH.
export function endFor(version: string, env: NodeJS.ProcessEnv): string;
// The service of the tunnel, which has to exist, ends at what this version does not open.
export function endsElsewhere(given: {
  version: string;
  env: NodeJS.ProcessEnv;
}): boolean;
export function writeTunnel(server: string, end: string): Promise<string>;
// A sentence for the owner, if there is something to do. Never rejects.
export function followTunnel(given: {
  version: string;
  before?: string;
  env: NodeJS.ProcessEnv;
}): Promise<string | undefined>;
