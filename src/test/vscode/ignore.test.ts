import * as assert from "assert";
import * as vscode from "vscode";
import { fixture, messagesFor, until, withSetting } from "./helpers";

suite("Ignore list", () => {
  const uri = fixture("errors.html");
  const hasHeading = () => messagesFor(uri).some((message) => message.startsWith("Section lacks heading"));
  const hasAlt = () => messagesFor(uri).some((message) => message.includes("“alt”"));

  setup(async () => {
    await vscode.window.showTextDocument(uri);
    await until("both problems", () => hasHeading() && hasAlt());
  });

  const quickFixes = async (start: string) => {
    const diagnostic = vscode.languages.getDiagnostics(uri).find(({ message }) => message.startsWith("Section lacks"))!;
    const actions = await vscode.commands.executeCommand<vscode.CodeAction[]>(
      "vscode.executeCodeActionProvider", uri, diagnostic.range
    );
    const action = actions.find(({ title }) => title.startsWith(start));
    assert.ok(action, actions.map(({ title }) => title).join("\n"));
    return action;
  };

  test("a setting hides messages, and applies without a reload", async () => {
    await withSetting("ignore", ["Section lacks heading"], async () => {
      await until("the heading warning to go", () => !hasHeading() && hasAlt());
    });
    await until("the heading warning to come back", hasHeading);
  });

  test("a quick fix adds the message to the workspace settings", async () => {
    const { command } = await quickFixes("W3C: Ignore in this workspace");
    await withSetting("ignore", undefined, async () => {
      await vscode.commands.executeCommand(command!.command, ...command!.arguments!);
      assert.deepStrictEqual(
        vscode.workspace.getConfiguration("OfflineW3cHTMLValidator").get("ignore"), ["Section lacks heading."]
      );
      await until("the heading warning to go", () => !hasHeading() && hasAlt());
    });
  });

  test("a quick fix adds a comment that works", async () => {
    const { edit } = await quickFixes("W3C: Ignore on this line");
    await vscode.workspace.applyEdit(edit!);
    const document = await vscode.workspace.openTextDocument(uri);
    assert.strictEqual(document.lineAt(4).text, "<!-- w3c-ignore-next-line Section lacks heading. -->");
    await document.save();
    try {
      await until("the heading warning to go", () => !hasHeading() && hasAlt());
    } finally {
      const undo = new vscode.WorkspaceEdit();
      undo.delete(uri, new vscode.Range(4, 0, 5, 0));
      await vscode.workspace.applyEdit(undo);
      await document.save();
    }
  });

  test("excluded files are not validated", async () => {
    await withSetting("exclude", ["**/err*.html"], async () => {
      await until("the problems to go", () => messagesFor(uri).length === 0);
    });
    await until("the problems to come back", hasAlt);
  });
});
