import * as path from "path";
import * as vscode from "vscode";
import { runOnce } from "./cli";
import { applyFilters } from "./filter";
import { log } from "./log";
import { resolveRuntime } from "./runtime";
import { readSettings } from "./settings";
import { Issue, Severity, parseReport } from "./vnu";

/** Marks our diagnostics in the Problems pane. */
export const DIAGNOSTIC_SOURCE = "W3C";

export type State =
  | { kind: "running" }
  | { kind: "done"; errors: number; warnings: number; infos: number; ignored: number }
  | { kind: "failed"; reason: string };

const SEVERITIES: Record<Severity, vscode.DiagnosticSeverity> = {
  error: vscode.DiagnosticSeverity.Error,
  warning: vscode.DiagnosticSeverity.Warning,
  information: vscode.DiagnosticSeverity.Information,
  hint: vscode.DiagnosticSeverity.Hint,
};

/** Validates documents and keeps the outcome per document. */
export class Validator implements vscode.Disposable {
  private readonly diagnostics = vscode.languages.createDiagnosticCollection("w3c-html-validator");
  private readonly runs = new Map<string, AbortController>();
  private readonly results = new Map<string, { version: number; state: State }>();
  private readonly changed = new vscode.EventEmitter<void>();
  private failureShown = false;

  /** Fires when the state of any document changes. */
  readonly onDidChange = this.changed.event;

  constructor(private readonly extensionPath: string) {}

  /** The outcome for the document as it is now, or undefined when it was not checked yet. */
  stateOf(document: vscode.TextDocument): State | undefined {
    const result = this.results.get(document.uri.toString());
    return result?.version === document.version ? result.state : undefined;
  }

  async validate(document: vscode.TextDocument): Promise<void> {
    const key = document.uri.toString();
    this.cancel(document);
    const run = new AbortController();
    this.runs.set(key, run);
    const version = document.version;
    const settings = readSettings(document);
    this.setState(key, version, { kind: "running" });

    let state: State;
    try {
      const text = document.getText();
      const started = Date.now();
      const runtime = resolveRuntime(this.extensionPath, settings.javaPath);
      const output = await runOnce(runtime, { ...settings, text, signal: run.signal });
      if (run.signal.aborted) {
        return;
      }
      const report = parseReport(output, text);
      const filterFile = await readFilterFile(document, settings.filterFile);
      if (run.signal.aborted) {
        return;
      }
      const { issues, ignored, invalidPatterns } = applyFilters(report.issues, text, settings, filterFile);
      for (const pattern of invalidPatterns) {
        log.error(`Not a valid regular expression: ${pattern}`);
      }
      log.debug(`${document.uri.fsPath}: ${issues.length} messages, ${ignored} ignored, in ${Date.now() - started} ms`);
      this.diagnostics.set(document.uri, issues.map(toDiagnostic));
      this.failureShown = false;
      state = { kind: "done", ...countBySeverity(issues), ignored };
    } catch (error) {
      // Replaced by a newer run, or the document was closed.
      if (run.signal.aborted) {
        return;
      }
      const reason = error instanceof Error ? error.message : String(error);
      this.reportFailure(document, reason);
      state = { kind: "failed", reason };
    } finally {
      if (this.runs.get(key) === run) {
        this.runs.delete(key);
      }
    }
    this.setState(key, version, state);
  }

  /** Stops a running check. Problems already shown stay until the next one. */
  cancel(document: vscode.TextDocument): void {
    this.runs.get(document.uri.toString())?.abort();
  }

  /** Forgets everything about a document. */
  forget(document: vscode.TextDocument): void {
    this.cancel(document);
    this.results.delete(document.uri.toString());
    this.diagnostics.delete(document.uri);
  }

  /** Forgets every document. */
  clear(): void {
    this.runs.forEach((run) => run.abort());
    this.results.clear();
    this.diagnostics.clear();
    this.changed.fire();
  }

  dispose(): void {
    this.runs.forEach((run) => run.abort());
    this.diagnostics.dispose();
    this.changed.dispose();
  }

  private setState(key: string, version: number, state: State): void {
    this.results.set(key, { version, state });
    this.changed.fire();
  }

  /** Shows one popup until validation works again; the rest goes to the log. */
  private reportFailure(document: vscode.TextDocument, reason: string): void {
    log.error(`${document.uri.fsPath}: ${reason}`);
    if (this.failureShown) {
      return;
    }
    this.failureShown = true;
    void vscode.window.showErrorMessage(`W3C validation failed. ${reason}`, "Show Log").then((choice) => {
      if (choice) {
        log.show();
      }
    });
  }
}

function toDiagnostic(issue: Issue): vscode.Diagnostic {
  const range = new vscode.Range(issue.startLine, issue.startColumn, issue.endLine, issue.endColumn);
  const diagnostic = new vscode.Diagnostic(range, issue.message, SEVERITIES[issue.severity]);
  diagnostic.source = DIAGNOSTIC_SOURCE;
  return diagnostic;
}

/** The filter file's location, or undefined when none is set. */
export function filterFileUri(document: vscode.TextDocument, filterFile: string): vscode.Uri | undefined {
  if (!filterFile) {
    return undefined;
  }
  const folder = vscode.workspace.getWorkspaceFolder(document.uri) ?? vscode.workspace.workspaceFolders?.[0];
  return path.isAbsolute(filterFile) || !folder
    ? vscode.Uri.file(filterFile)
    : vscode.Uri.joinPath(folder.uri, filterFile);
}

async function readFilterFile(document: vscode.TextDocument, filterFile: string): Promise<string> {
  const uri = filterFileUri(document, filterFile);
  if (!uri) {
    return "";
  }
  try {
    return Buffer.from(await vscode.workspace.fs.readFile(uri)).toString("utf8");
  } catch {
    log.error(`Cannot read the filter file ${uri.fsPath}`);
    return "";
  }
}

function countBySeverity(issues: Issue[]) {
  const count = (...severities: Severity[]) =>
    issues.filter((issue) => severities.includes(issue.severity)).length;
  return { errors: count("error"), warnings: count("warning"), infos: count("information", "hint") };
}
