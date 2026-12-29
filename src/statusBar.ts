import * as vscode from "vscode";
import { State } from "./validator";

export class StatusBar implements vscode.Disposable {
  private readonly item = vscode.window.createStatusBarItem("w3c", vscode.StatusBarAlignment.Left, -100);

  constructor() {
    this.item.name = "W3C HTML Validator";
  }

  get text(): string {
    return this.item.text;
  }

  /** Whether it shows the colour for a file without problems. */
  get passed(): boolean {
    return this.item.color !== undefined;
  }

  hide(): void {
    this.item.hide();
  }

  /** Shows the state of the active document; undefined means not checked yet. */
  update(enabled: boolean, state: State | undefined, waitingForServer: boolean): void {
    // Icons come after the name, so that stays in one place.
    let text = "W3C";
    let summary = "Not validated yet";
    // VS Code supports only these two background colours.
    let background: string | undefined;
    let passed = false;
    let command = "offlineW3C.toggleValidation";
    if (!enabled) {
      text = "W3C $(circle-slash)";
      summary = "Validation is off in this workspace";
    } else if (waitingForServer) {
      text = "W3C $(loading~spin) starting…";
      summary = "Starting the checker. This takes a few seconds; after that, checks are fast.";
    } else if (state?.kind === "running") {
      text = "W3C $(loading~spin)";
      summary = "Validating…";
    } else if (state?.kind === "failed") {
      text = "W3C $(warning) failed";
      summary = state.reason;
      background = "statusBarItem.warningBackground";
      command = "offlineW3C.showLog";
    } else if (state) {
      const found = [
        ...count(state.errors, "error"),
        ...count(state.warnings, "warning"),
        ...count(state.infos, "info", "info"),
      ].join(", ");
      text = found ? `W3C: ${found}` : "W3C $(check)";
      summary = `${found || "No problems found"}${state.ignored ? ` (${state.ignored} ignored)` : ""}`;
      passed = !found;
      if (found) {
        command = "workbench.actions.view.problems";
      }
      if (state.errors) {
        background = "statusBarItem.errorBackground";
      } else if (state.warnings) {
        background = "statusBarItem.warningBackground";
      }
    }
    this.item.text = text;
    this.item.command = command;
    this.item.backgroundColor = background ? new vscode.ThemeColor(background) : undefined;
    // There is no green background, so the text itself is green.
    this.item.color = passed ? new vscode.ThemeColor("offlineW3C.passedForeground") : undefined;
    this.item.tooltip = tooltip(summary, enabled);
    this.item.show();
  }

  dispose(): void {
    this.item.dispose();
  }
}

function tooltip(summary: string, enabled: boolean): vscode.MarkdownString {
  const text = new vscode.MarkdownString("**W3C HTML Validator**\n\n");
  text.appendText(summary);
  text.appendMarkdown(
    "\n\n[Validate now](command:offlineW3C.validateFile)" +
      ` · [Turn ${enabled ? "off" : "on"}](command:offlineW3C.toggleValidation)` +
      " · [Show log](command:offlineW3C.showLog)"
  );
  text.isTrusted = {
    enabledCommands: ["offlineW3C.validateFile", "offlineW3C.toggleValidation", "offlineW3C.showLog"],
  };
  return text;
}

function count(amount: number, one: string, many = `${one}s`): string[] {
  return amount ? [`${amount} ${amount === 1 ? one : many}`] : [];
}
