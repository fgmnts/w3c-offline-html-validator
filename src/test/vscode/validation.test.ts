import * as assert from "assert";
import * as path from "path";
import * as vscode from "vscode";

const fixtures = path.join(__dirname, "..", "..", "..", "test", "fixtures");

async function until(what: string, check: () => boolean): Promise<void> {
  for (let i = 0; i < 300; i++) {
    if (check()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.fail(`Timed out waiting for ${what}`);
}

suite("Validation", () => {
  test("reports problems when an HTML file is opened", async () => {
    const uri = vscode.Uri.file(path.join(fixtures, "errors.html"));
    await vscode.window.showTextDocument(uri);
    await until("diagnostics", () => vscode.languages.getDiagnostics(uri).length > 0);
    const messages = vscode.languages.getDiagnostics(uri).map((diagnostic) => diagnostic.message);
    assert.ok(messages.some((message) => message.includes("alt")), messages.join("\n"));
    assert.ok(messages.some((message) => message.startsWith("Section lacks heading")), messages.join("\n"));
  });
});
