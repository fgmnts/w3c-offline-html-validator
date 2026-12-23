import * as vscode from "vscode";
import { registerIgnoreActions } from "./ignoreActions";
import { createLog } from "./log";
import { SECTION, readSettings } from "./settings";
import { StatusBar } from "./statusBar";
import { Validator, filterFileUri } from "./validator";

const ENABLED_KEY = "offlineW3C.isValidationEnabled";

export function activate(context: vscode.ExtensionContext): void {
  const validator = new Validator(context.extensionPath);
  const statusBar = new StatusBar();
  context.subscriptions.push(createLog(), validator, statusBar);

  const isEnabled = () => context.globalState.get(ENABLED_KEY, true);
  const isSupported = (document: vscode.TextDocument) =>
    document.languageId === "html" &&
    !readSettings(document).exclude.some((pattern) => vscode.languages.match({ pattern }, document));

  /** Starting Java after every pause in typing would be too heavy, so this needs the server. */
  const isLive = (document: vscode.TextDocument) => {
    const { validateOnType, validationMode } = readSettings(document);
    return validateOnType && validationMode === "server";
  };

  const refreshStatusBar = () => {
    const document = vscode.window.activeTextEditor?.document;
    const state = document && (isLive(document) ? validator.lastStateOf(document) : validator.stateOf(document));
    statusBar.update(isEnabled(), state);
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

  /** Starts over, for when the outcome may differ without an edit. */
  const revalidate = () => {
    validator.clear();
    new Set(vscode.window.visibleTextEditors.map((editor) => editor.document)).forEach((document) => void validate(document));
  };

  context.subscriptions.push(
    registerIgnoreActions(isSupported),
    validator.onDidChange(refreshStatusBar),
    vscode.commands.registerCommand("offlineW3C.toggleValidation", async () => {
      await context.globalState.update(ENABLED_KEY, !isEnabled());
      revalidate();
    }),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration(SECTION)) {
        revalidate();
      }
    }),
    vscode.workspace.onDidSaveTextDocument((document) => {
      const filterFile = filterFileUri(document, readSettings(document).filterFile);
      if (filterFile?.toString() === document.uri.toString()) {
        revalidate();
      } else {
        void validate(document);
      }
    }),
    vscode.window.onDidChangeActiveTextEditor((editor) => {
      refreshStatusBar();
      validateIfNew(editor?.document);
    }),
    vscode.workspace.onDidChangeTextDocument(({ document, contentChanges }) => {
      if (contentChanges.length && isEnabled() && isSupported(document)) {
        if (isLive(document)) {
          validator.validateSoon(document);
        } else {
          validator.cancel(document);
          refreshStatusBar();
        }
      }
    }),
    vscode.workspace.onDidCloseTextDocument((document) => validator.forget(document))
  );

  refreshStatusBar();
  validateIfNew(vscode.window.activeTextEditor?.document);
}
