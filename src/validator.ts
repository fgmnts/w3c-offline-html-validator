import * as path from "path";
import * as vscode from "vscode";
import { contentTypeOf } from "./contentType";
import { Engine } from "./engine";
import { applyFilters } from "./filter";
import { log } from "./log";
import { resolveRuntime } from "./runtime";
import { readSettings } from "./settings";
import { Issue, Severity } from "./vnu";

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

const TYPING_PAUSE_MS = 400;
const SPINNER_DELAY_MS = 200;

/** Validates documents and keeps the outcome per document. */
export class Validator implements vscode.Disposable {
  private readonly diagnostics = vscode.languages.createDiagnosticCollection("w3c-html-validator");
  private readonly engine = new Engine((reason) =>
    log.error(`The validator server failed, so each check starts Java for now: ${reason}`)
  );
  private readonly runs = new Map<string, AbortController>();
  private readonly timers = new Map<string, NodeJS.Timeout>();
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

  /** The last known outcome, which may be from before the latest edits. */
  lastStateOf(document: vscode.TextDocument): State | undefined {
    return this.results.get(document.uri.toString())?.state;
  }

  /** Validates once typing pauses. */
  validateSoon(document: vscode.TextDocument): void {
    this.cancel(document);
    this.timers.set(
      document.uri.toString(),
      setTimeout(() => void this.validate(document), TYPING_PAUSE_MS)
    );
  }

  async validate(document: vscode.TextDocument): Promise<void> {
    const key = document.uri.toString();
    this.cancel(document);
    const run = new AbortController();
    this.runs.set(key, run);
    const version = document.version;
    const settings = readSettings(document);
    // Most checks are done before a spinner would be noticed.
    const spinner = setTimeout(() => this.setState(key, version, { kind: "running" }), SPINNER_DELAY_MS);

    let state: State;
    try {
      const text = document.getText();
      const started = Date.now();
      const runtime = resolveRuntime(this.extensionPath, settings.javaPath);
      const report = await this.engine.check(runtime, settings.validationMode, {
        ...settings,
        text,
        contentType: contentTypeOf(document.uri.path),
        signal: run.signal,
      });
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
      clearTimeout(spinner);
      if (this.runs.get(key) === run) {
        this.runs.delete(key);
      }
    }
    this.setState(key, version, state);
  }

  /** Stops a running or planned check. Problems already shown stay until the next one. */
  cancel(document: vscode.TextDocument): void {
    const key = document.uri.toString();
    this.runs.get(key)?.abort();
    clearTimeout(this.timers.get(key));
    this.timers.delete(key);
  }

  /** Forgets everything about a document. */
  forget(document: vscode.TextDocument): void {
    this.cancel(document);
    this.results.delete(document.uri.toString());
    this.diagnostics.delete(document.uri);
  }

  /** Forgets every document. */
  clear(): void {
    this.stopAll();
    this.engine.reset();
    this.results.clear();
    this.diagnostics.clear();
    this.changed.fire();
  }

  dispose(): void {
    this.stopAll();
    this.engine.reset();
    this.diagnostics.dispose();
    this.changed.dispose();
  }

  private stopAll(): void {
    this.runs.forEach((run) => run.abort());
    this.timers.forEach((timer) => clearTimeout(timer));
    this.timers.clear();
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
