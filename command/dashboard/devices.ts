// Opens the socket of the paired devices, where the tunnel ends. `deploy/tunnel.mjs` looks for
// this file in each version to know if it has the socket, so it must not move.
import { type Server } from "node:http";
import { devicesBeside, openDoor } from "../doors.ts";

// `socket` is the one of the service for the dashboard.
export const openDevices = (server: Server, socket: string) =>
  openDoor(devicesBeside(socket), server);
