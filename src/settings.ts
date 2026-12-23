import * as vscode from "vscode";

export const SECTION = "OfflineW3cHTMLValidator";

/** Reads the settings that apply to a document; always fresh, so changes need no reload. */
export function readSettings(scope?: vscode.ConfigurationScope) {
  const config = vscode.workspace.getConfiguration(SECTION, scope);
  return {
    autoOpenProblems: config.get("autoOpenProblems", false),
    noStream: config.get("noStream", true),
    noLangDetect: config.get("noLangDetect", true),
    enableDebugLogging: config.get("enableDebugLogging", false),
    javaPath: config.get("javaPath", ""),
    validateOnOpen: config.get("validateOnOpen", true),
  };
}
