import * as assert from "assert";
import * as path from "path";
import * as vscode from "vscode";

export const fixtures = path.join(__dirname, "..", "..", "..", "test", "fixtures");
export const fixture = (name: string) => vscode.Uri.file(path.join(fixtures, name));

/** Our problems only; VS Code checks CSS by itself too. */
export const messagesFor = (uri: vscode.Uri) =>
  vscode.languages.getDiagnostics(uri).filter(({ source }) => source === "W3C").map(({ message }) => message);

export async function until(what: string, check: () => boolean, seconds = 30): Promise<void> {
  for (let i = 0; i < seconds * 10; i++) {
    if (check()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.fail(`Timed out waiting for ${what}`);
}

/** Changes a workspace setting for the duration of a test. */
export async function withSetting(name: string, value: unknown, run: () => Promise<void>): Promise<void> {
  const update = (to: unknown) =>
    vscode.workspace.getConfiguration("OfflineW3cHTMLValidator").update(name, to, vscode.ConfigurationTarget.Workspace);
  await update(value);
  try {
    await run();
  } finally {
    await update(undefined);
  }
}
