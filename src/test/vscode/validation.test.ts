import * as assert from "assert";
import * as vscode from "vscode";
import { fixture, messagesFor, until } from "./helpers";

suite("Validation", () => {
  test("reports problems when an HTML file is opened", async () => {
    const uri = fixture("errors.html");
    await vscode.window.showTextDocument(uri);
    await until("diagnostics", () => vscode.languages.getDiagnostics(uri).length > 0);

    const [heading, alt] = [/^Section lacks heading/, /“alt”/].map((pattern) =>
      vscode.languages.getDiagnostics(uri).find((diagnostic) => pattern.test(diagnostic.message))
    );
    assert.ok(heading && alt, messagesFor(uri).join("\n"));
    assert.strictEqual(heading.severity, vscode.DiagnosticSeverity.Warning);
    assert.strictEqual(alt.severity, vscode.DiagnosticSeverity.Error);
    assert.strictEqual(alt.source, "W3C");
    assert.ok(alt.range.isEqual(new vscode.Range(5, 0, 5, 17)));
  });

  test("validates what is in the editor, saved or not", async () => {
    const document = await vscode.workspace.openTextDocument({
      language: "html",
      content: '<!DOCTYPE html>\n<html lang="en"><title>x</title><img src="a.png"></html>',
    });
    await vscode.window.showTextDocument(document);
    await until("diagnostics", () => messagesFor(document.uri).some((message) => message.includes("“alt”")));
  });

  test("finishes a file after switching to another one", async () => {
    await vscode.commands.executeCommand("workbench.action.closeAllEditors");
    const uri = fixture("errors.html");
    await until("a clean start", () => vscode.languages.getDiagnostics(uri).length === 0);
    await vscode.window.showTextDocument(uri, { preview: false });
    await vscode.window.showTextDocument(fixture("valid.html"), { preview: false });
    await until("diagnostics", () => vscode.languages.getDiagnostics(uri).length > 0);
    assert.deepStrictEqual(messagesFor(fixture("valid.html")), []);
  });

  test("turning validation off clears the problems, turning it on brings them back", async () => {
    const uri = fixture("errors.html");
    await vscode.window.showTextDocument(uri);
    await until("diagnostics", () => vscode.languages.getDiagnostics(uri).length > 0);
    await vscode.commands.executeCommand("offlineW3C.toggleValidation");
    assert.deepStrictEqual(messagesFor(uri), []);
    await vscode.commands.executeCommand("offlineW3C.toggleValidation");
    await until("diagnostics", () => vscode.languages.getDiagnostics(uri).length > 0);
  });
});
