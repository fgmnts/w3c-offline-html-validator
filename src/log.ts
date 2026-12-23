import * as vscode from "vscode";
import { readSettings } from "./settings";

let channel: vscode.LogOutputChannel | undefined;

export function createLog(): vscode.Disposable {
  channel = vscode.window.createOutputChannel("W3C HTML Validator", { log: true });
  return channel;
}

export const log = {
  show: () => channel?.show(true),
  error: (message: string) => channel?.error(message),
  info: (message: string) => channel?.info(message),
  /** Only shown with `enableDebugLogging`, or with the channel's own log level on Debug. */
  debug: (message: string) =>
    readSettings().enableDebugLogging ? channel?.info(message) : channel?.debug(message),
};
