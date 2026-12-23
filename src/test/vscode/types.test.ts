import * as assert from "assert";
import * as fs from "fs/promises";
import * as vscode from "vscode";
import { fixture, messagesFor, until, withSetting } from "./helpers";

suite("File types and commands", () => {
  for (const [setting, file, problem] of [["checkCss", "errors.css", "colr"], ["checkSvg", "errors.svg", "foo"]]) {
    test(`${setting} validates ${file}`, async () => {
      const uri = fixture(file);
      await vscode.window.showTextDocument(uri);
      await withSetting(setting, true, () =>
        until("a problem", () => messagesFor(uri).some((message) => message.includes(problem)))
      );
      await until("the problem to go", () => messagesFor(uri).length === 0);
    });
  }

  test("validates the workspace, including files that are not open", async () => {
    const closed = fixture("closed/never-opened.html");
    assert.deepStrictEqual(messagesFor(closed), []);
    void vscode.commands.executeCommand("offlineW3C.validateWorkspace");
    await until("problems in the closed file", () => messagesFor(closed).length === 2);
    await withSetting("ignore", ["Section lacks heading"], () =>
      until("the ignored message to go there too", () => messagesFor(closed).length === 1)
    );
  });

  test("a deleted file does not stop the others", async () => {
    const closed = fixture("closed/never-opened.html");
    const gone = fixture("closed/gone.html");
    await vscode.workspace.fs.copy(closed, gone, { overwrite: true });
    try {
      void vscode.commands.executeCommand("offlineW3C.validateWorkspace");
      await until("problems in both files", () => messagesFor(gone).length === 2 && messagesFor(closed).length === 2);
    } finally {
      // Not through the workspace, like a checkout in a terminal.
      await fs.rm(gone.fsPath, { force: true });
    }
    await withSetting("ignore", ["Section lacks heading"], () =>
      until("the other file to be checked again", () => messagesFor(closed).length === 1)
    );
  });

  test("validates a file on request while validation is off", async () => {
    const uri = fixture("errors.html");
    await vscode.window.showTextDocument(uri);
    await withSetting("enabled", false, async () => {
      await until("no problems", () => messagesFor(uri).length === 0);
      await vscode.commands.executeCommand("offlineW3C.validateFile");
      assert.strictEqual(messagesFor(uri).length, 2);
    });
  });
});
