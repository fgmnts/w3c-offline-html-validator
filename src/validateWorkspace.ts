import * as vscode from "vscode";
import { filePatterns } from "./contentType";
import { readSettings } from "./settings";
import { Validator } from "./validator";

/** The files of a supported type in the workspace. */
export async function findFiles(limit?: number): Promise<vscode.Uri[]> {
  const uris: vscode.Uri[] = [];
  for (const folder of vscode.workspace.workspaceFolders ?? []) {
    const settings = readSettings(folder);
    const include = new vscode.RelativePattern(folder, `**/*.{${filePatterns(settings).join(",")}}`);
    const exclude = settings.exclude.length ? `{${settings.exclude.join(",")}}` : undefined;
    uris.push(...(await vscode.workspace.findFiles(include, exclude, limit)));
  }
  return uris;
}

/** Validates every file of a supported type in the workspace, with a progress notification. */
export async function validateWorkspace(validator: Validator): Promise<void> {
  const uris = await findFiles();
  if (!uris.length) {
    void vscode.window.showInformationMessage("W3C: No files to validate in this workspace.");
    return;
  }

  const run = new AbortController();
  const result = await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: "W3C: Validating workspace", cancellable: true },
    (progress, token) => {
      token.onCancellationRequested(() => run.abort());
      return validator.validateFiles(uris, run.signal, (done) =>
        progress.report({ message: `${done} of ${uris.length}`, increment: 100 / uris.length })
      );
    }
  );
  // Cancelled, or failed, which the validator has reported by itself.
  if (!result) {
    return;
  }
  const { checked, withProblems } = result;
  const skipped = uris.length - checked;
  const files =
    `${checked} ${checked === 1 ? "file" : "files"}` + (skipped ? ` (${skipped} could not be read, see the log)` : "");
  if (!withProblems) {
    void vscode.window.showInformationMessage(`W3C: Validated ${files}, no problems found.`);
    return;
  }
  const choice = await vscode.window.showInformationMessage(
    `W3C: Validated ${files}, ${withProblems} with problems.`,
    "Show Problems"
  );
  if (choice) {
    void vscode.commands.executeCommand("workbench.actions.view.problems");
  }
}
