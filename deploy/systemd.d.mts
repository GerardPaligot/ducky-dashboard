import { type Manager, type Service } from "./service.mjs";

export function unitOf(service: Service): string;
export function isSupported(osRelease: string): boolean;
export const systemd: Manager;
