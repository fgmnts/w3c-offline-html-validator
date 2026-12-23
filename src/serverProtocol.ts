import { createHash } from "crypto";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { Runtime } from "./runtime";

/** What the extension passes to the server host. */
export interface HostOptions {
  address: string;
  java: string;
  jar: string;
  /** The port to use when it is free; 0 for any port. */
  port: number;
  /** How long to keep running once no window is connected. */
  lingerMs: number;
}

/** The one line the server host sends to every window that connects. */
export type HostMessage = { port: number } | { error: string };

/** The checker refuses requests without this header. */
export const USER_AGENT = "w3c-offline-html-validator";

/** Change this when windows with old and new code must not share a host. */
const PROTOCOL = 1;

/**
 * Where windows find each other's server. Windows with the same Java and the
 * same jar, and preferred port, get the same address; anything else gets a
 * server of its own.
 */
export function hostAddress(runtime: Runtime, port = 0): string {
  const { mtimeMs, size } = fs.statSync(runtime.jar);
  const key = [PROTOCOL, os.userInfo().username, runtime.java, runtime.jar, mtimeMs, size, port].join("\0");
  const name = `w3c-validator-${createHash("sha256").update(key).digest("hex").slice(0, 16)}`;
  return process.platform === "win32"
    ? `\\\\.\\pipe\\${name}`
    : path.join(process.env.XDG_RUNTIME_DIR || os.tmpdir(), `${name}.sock`);
}
