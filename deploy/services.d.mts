// The PATH of a terminal, for a service.
export function pathFor(path?: string): string;
// The names that the system gives to the services.
export const labels: Record<"dashboard" | "server" | "tunnel", string>;
// Writes the service of the page, from the variables of the server.
export function writeDashboard(env: NodeJS.ProcessEnv): Promise<void>;
