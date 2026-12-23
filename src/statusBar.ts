import * as vscode from "vscode";
import { State } from "./validator";

export class StatusBar implements vscode.Disposable {
  private readonly item = vscode.window.createStatusBarItem("w3c", vscode.StatusBarAlignment.Left, -100);

  constructor() {
    this.item.name = "W3C HTML Validator";
    this.item.command = "offlineW3C.toggleValidation";
  }

  /** Shows the state of the active document; undefined means not checked yet. */
  update(enabled: boolean, state: State | undefined): void {
    // VS Code supports only these two background colours.
    let background: string | undefined;
    if (!enabled) {
      this.item.text = "$(circle-slash) W3C";
      this.item.tooltip = "W3C HTML validation is off. Click to turn it on.";
    } else if (!state) {
      this.item.text = "W3C";
      this.item.tooltip = "Not validated yet. Click to turn W3C HTML validation off.";
    } else if (state.kind === "running") {
      this.item.text = "$(loading~spin) W3C";
      this.item.tooltip = "Validating…";
    } else if (state.kind === "failed") {
      this.item.text = "$(warning) W3C: failed";
      this.item.tooltip = state.reason;
      background = "statusBarItem.warningBackground";
    } else {
      const found = [
        ...count(state.errors, "error"),
        ...count(state.warnings, "warning"),
        ...count(state.infos, "info", "info"),
      ];
      this.item.text = found.length ? `W3C: ${found.join(", ")}` : "$(check) W3C";
      this.item.tooltip = found.length ? `W3C validation: ${found.join(", ")}` : "W3C validation: no problems found";
      if (state.ignored) {
        this.item.tooltip += ` (${state.ignored} ignored)`;
      }
      if (state.errors) {
        background = "statusBarItem.errorBackground";
      } else if (state.warnings) {
        background = "statusBarItem.warningBackground";
      }
    }
    this.item.backgroundColor = background ? new vscode.ThemeColor(background) : undefined;
    this.item.show();
  }

  dispose(): void {
    this.item.dispose();
  }
}

function count(amount: number, one: string, many = `${one}s`): string[] {
  return amount ? [`${amount} ${amount === 1 ? one : many}`] : [];
}
