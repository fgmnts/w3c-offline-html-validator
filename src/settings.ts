import * as vscode from "vscode";
import { ValidationMode } from "./engine";
import { Severity } from "./vnu";

export const SECTION = "OfflineW3cHTMLValidator";

/** Reads the settings that apply to a document; always fresh, so changes need no reload. */
export function readSettings(scope?: vscode.ConfigurationScope) {
  const config = vscode.workspace.getConfiguration(SECTION, scope);
  const ignore = config.inspect<string[]>("ignore");
  return {
    // A workspace list would normally replace the user's list; here they add up.
    ignore: [
      ...(ignore?.globalValue ?? []),
      ...(ignore?.workspaceValue ?? []),
      ...(ignore?.workspaceFolderValue ?? []),
    ],
    ignorePresets: config.get<string[]>("ignorePresets", []),
    severityOverrides: config.get<Record<string, string>>("severityOverrides", {}),
    minimumSeverity: config.get<Severity>("minimumSeverity", "hint"),
    filterFile: config.get("filterFile", ""),
    enabled: config.get("enabled", true),
    autoUpdate: config.get("autoUpdate", true),
    languages: config.get<string[]>("languages", []),
    checkCss: config.get("checkCss", false),
    checkSvg: config.get("checkSvg", false),
    exclude: config.get<string[]>("exclude", []),
    autoOpenProblems: config.get("autoOpenProblems", false),
    noStream: config.get("noStream", true),
    noLangDetect: config.get("noLangDetect", true),
    enableDebugLogging: config.get("enableDebugLogging", false),
    javaPath: config.get("javaPath", ""),
    serverPort: validPort(config.get("serverPort", 0)),
    validateOnOpen: config.get("validateOnOpen", true),
    validateOnType: config.get("validateOnType", false),
    validationMode: config.get<ValidationMode>("validationMode", "server"),
  };
}

/** VS Code warns about a wrong value in settings.json, but passes it on all the same. */
function validPort(port: unknown): number {
  return Number.isInteger(port) && (port as number) > 0 && (port as number) < 65536 ? (port as number) : 0;
}
