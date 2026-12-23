import * as vscode from "vscode";
import { createLog } from "./log";
import { readSettings } from "./settings";
import { StatusBar } from "./statusBar";
import { Validator } from "./validator";

const ENABLED_KEY = "offlineW3C.isValidationEnabled";

export function activate(context: vscode.ExtensionContext): void {
  const validator = new Validator(context.extensionPath);
  const statusBar = new StatusBar();
  context.subscriptions.push(createLog(), validator, statusBar);

  const isEnabled = () => context.globalState.get(ENABLED_KEY, true);
  const isSupported = (document: vscode.TextDocument) => document.languageId === "html";

  const refreshStatusBar = () => {
    const document = vscode.window.activeTextEditor?.document;
    statusBar.update(isEnabled(), document && validator.stateOf(document));
  };

  const validate = async (document: vscode.TextDocument) => {
    if (!isEnabled() || !isSupported(document)) {
      return;
    }
    await validator.validate(document);
    const state = validator.stateOf(document);
    if (state?.kind === "done" && state.errors && readSettings(document).autoOpenProblems) {
      void vscode.commands.executeCommand("workbench.actions.view.problems");
    }
  };

  const validateIfNew = (document: vscode.TextDocument | undefined) => {
    if (document && readSettings(document).validateOnOpen && !validator.stateOf(document)) {
      void validate(document);
    }
  };

  context.subscriptions.push(
    validator.onDidChange(refreshStatusBar),
    vscode.commands.registerCommand("offlineW3C.toggleValidation", async () => {
      await context.globalState.update(ENABLED_KEY, !isEnabled());
      validator.clear();
      const document = vscode.window.activeTextEditor?.document;
      if (document) {
        void validate(document);
      }
    }),
    vscode.workspace.onDidSaveTextDocument((document) => void validate(document)),
    vscode.window.onDidChangeActiveTextEditor((editor) => {
      refreshStatusBar();
      validateIfNew(editor?.document);
    }),
    vscode.workspace.onDidChangeTextDocument(({ document, contentChanges }) => {
      if (contentChanges.length && isSupported(document)) {
        validator.cancel(document);
        refreshStatusBar();
      }
    }),
    vscode.workspace.onDidCloseTextDocument((document) => validator.forget(document))
  );

  refreshStatusBar();
  validateIfNew(vscode.window.activeTextEditor?.document);
}
