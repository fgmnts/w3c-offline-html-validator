import * as vscode from "vscode";
import { registerAutoUpdate } from "./autoUpdate";
import { contentTypeOf } from "./contentType";
import { registerIgnoreActions } from "./ignoreActions";
import { createLog, log } from "./log";
import { SECTION, readSettings } from "./settings";
import { StatusBar } from "./statusBar";
import { ValidatorStore } from "./updater";
import { findFiles, validateWorkspace } from "./validateWorkspace";
import { Validator, filterFileUri } from "./validator";

const ENABLED_KEY = "offlineW3C.isValidationEnabled";

/** What the extension shares, for its own tests. */
export interface Api {
  statusBarText(): string;
  statusBarPassed(): boolean;
}

export async function activate(context: vscode.ExtensionContext): Promise<Api> {
  const store = new ValidatorStore(context.extensionPath, vscode.Uri.joinPath(context.globalStorageUri, "vnu").fsPath);
  store.cleanUp();
  const validator = new Validator(context.extensionPath, store);
  const statusBar = new StatusBar();
  context.subscriptions.push(createLog(), validator, statusBar);
  log.info(`Using vnu ${store.current().version}`);

  // Until 0.1.2 the switch in the status bar was for all workspaces at once.
  if (context.globalState.get(ENABLED_KEY) === false) {
    await vscode.workspace.getConfiguration(SECTION).update("enabled", false, vscode.ConfigurationTarget.Global);
  }
  await context.globalState.update(ENABLED_KEY, undefined);

  /** The switch in the status bar wins from the setting, in this workspace only. */
  const isEnabled = () => context.workspaceState.get<boolean>(ENABLED_KEY) ?? readSettings().enabled;

  const isKnownType = (document: vscode.TextDocument) =>
    contentTypeOf(document, readSettings(document)) !== undefined;

  const isSupported = (document: vscode.TextDocument) =>
    isKnownType(document) &&
    !readSettings(document).exclude.some((pattern) => vscode.languages.match({ pattern }, document));

  /** Starting Java after every pause in typing would be too heavy, so this needs the server. */
  const isLive = (document: vscode.TextDocument) => {
    const { validateOnType, validationMode } = readSettings(document);
    return validateOnType && validationMode === "server";
  };

  const refreshStatusBar = () => {
    const document = vscode.window.activeTextEditor?.document;
    if (document && isSupported(document)) {
      // Stays until the next check, just like the problems in the editor.
      statusBar.update(isEnabled(), validator.lastStateOf(document));
    } else {
      statusBar.hide();
    }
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

  /** Has the server ready before the first check, but only where there is something to check. */
  const prepare = async () => {
    if (isEnabled() && (vscode.workspace.textDocuments.some(isSupported) || (await findFiles(1)).length)) {
      validator.warmUp();
    }
  };

  const validateIfNew = (document: vscode.TextDocument | undefined) => {
    if (document && readSettings(document).validateOnOpen && !validator.stateOf(document)) {
      void validate(document);
    }
  };

  /** Starts over, for when the outcome may differ without an edit. */
  const revalidate = () => {
    const covered = validator.clear();
    if (isEnabled()) {
      void validator.validateFiles(covered);
    }
    void prepare();
    new Set(vscode.window.visibleTextEditors.map((editor) => editor.document)).forEach(
      (document) => void validate(document)
    );
  };

  context.subscriptions.push(
    registerIgnoreActions(isSupported),
    registerAutoUpdate(context, store, revalidate),
    validator.onDidChange(refreshStatusBar),
    vscode.commands.registerCommand("offlineW3C.toggleValidation", async () => {
      await context.workspaceState.update(ENABLED_KEY, !isEnabled());
      revalidate();
    }),
    vscode.commands.registerCommand("offlineW3C.validateFile", async () => {
      const document = vscode.window.activeTextEditor?.document;
      if (document && isKnownType(document)) {
        await validator.validate(document);
      } else {
        void vscode.window.showInformationMessage(
          "W3C: This type of file is not validated. See the settings languages, checkCss and checkSvg."
        );
      }
    }),
    vscode.commands.registerCommand("offlineW3C.validateWorkspace", () => validateWorkspace(validator)),
    vscode.commands.registerCommand("offlineW3C.showLog", () => log.show()),
    vscode.workspace.onDidChangeConfiguration(async (event) => {
      if (event.affectsConfiguration(`${SECTION}.enabled`)) {
        await context.workspaceState.update(ENABLED_KEY, undefined);
      }
      if (event.affectsConfiguration(SECTION)) {
        revalidate();
      }
    }),
    vscode.workspace.onDidSaveTextDocument((document) => {
      const filterFile = filterFileUri(document.uri, readSettings(document).filterFile);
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
      if (!contentChanges.length || !isEnabled() || !isSupported(document)) {
        return;
      }
      if (isLive(document)) {
        validator.validateSoon(document);
      } else {
        // It stops after a while without checks; have it back before the file is saved.
        validator.warmUp();
      }
    }),
    vscode.workspace.onDidCloseTextDocument((document) => validator.close(document)),
    vscode.workspace.onDidDeleteFiles(({ files }) => validator.remove(files)),
    vscode.workspace.onDidRenameFiles(({ files }) => validator.remove(files.map(({ oldUri }) => oldUri)))
  );

  refreshStatusBar();
  validateIfNew(vscode.window.activeTextEditor?.document);
  void prepare();
  return { statusBarText: () => statusBar.text, statusBarPassed: () => statusBar.passed };
}
