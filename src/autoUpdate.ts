import * as vscode from "vscode";
import { log } from "./log";
import { resolveRuntime } from "./runtime";
import { readSettings } from "./settings";
import { GRACE_DAYS, ValidatorStore } from "./updater";

const LAST_CHECK_KEY = "offlineW3C.lastUpdateCheck";
/** Releases come every few days and are 30 MB, so weekly is often enough. */
const INTERVAL_MS = 7 * 24 * 60 * 60_000;
/** Leaves the start of the editor alone. */
const DELAY_MS = 60_000;

/** Keeps the validator up to date in the background, and on request. */
export function registerAutoUpdate(
  context: vscode.ExtensionContext,
  store: ValidatorStore,
  onUpdated: () => void
): vscode.Disposable {
  const update = async () => {
    await context.globalState.update(LAST_CHECK_KEY, Date.now());
    const runtime = resolveRuntime(context.extensionPath, readSettings().javaPath);
    const version = await store.update(runtime);
    log.info(version ? `Updated the validator to vnu ${version}` : `vnu ${store.current().version} is up to date`);
    if (version) {
      onUpdated();
    }
    return version;
  };

  const updateWhenDue = async () => {
    const last = context.globalState.get(LAST_CHECK_KEY, 0);
    if (!readSettings().autoUpdate || Date.now() - last < INTERVAL_MS) {
      return;
    }
    try {
      await update();
    } catch (error) {
      // Being offline is fine; the validator that is there keeps working.
      log.info(`Could not update the validator: ${error instanceof Error ? error.message : error}`);
    }
  };

  const timer = setTimeout(() => void updateWhenDue(), DELAY_MS);
  return vscode.Disposable.from(
    new vscode.Disposable(() => clearTimeout(timer)),
    vscode.commands.registerCommand("offlineW3C.updateValidator", async () => {
      try {
        const version = await vscode.window.withProgress(
          { location: vscode.ProgressLocation.Notification, title: "W3C: Looking for a newer validator…" },
          update
        );
        void vscode.window.showInformationMessage(
          version
            ? `W3C: The validator is now vnu ${version}.`
            : `W3C: vnu ${store.current().version} is the newest release that is at least ${GRACE_DAYS} days old.`
        );
      } catch (error) {
        void vscode.window.showErrorMessage(
          `W3C: Could not update the validator. ${error instanceof Error ? error.message : error}`
        );
      }
    })
  );
}
