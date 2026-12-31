import { type Manager, type Service } from "./service.mjs";

export const domain: string;
// The file of a service that stays, and the one of a job.
export function plistOf(service: Omit<Service, "keep">): string;
export function jobOf(service: Omit<Service, "keep">): string;
export const launchd: Manager;
