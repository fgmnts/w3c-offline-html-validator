import * as path from "path";
import * as vscode from "vscode";
import { ContentType, contentTypeOf } from "./contentType";
import { Engine, ValidationMode } from "./engine";
import { applyFilters } from "./filter";
import { log } from "./log";
import { resolveRuntime } from "./runtime";
import { readSettings } from "./settings";
import { isWaitingForServer } from "./starting";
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
const FILES_AT_ONCE = 4;

/** Validates documents and keeps the outcome per document. */
export class Validator implements vscode.Disposable {
  private readonly diagnostics = vscode.languages.createDiagnosticCollection("w3c-html-validator");
  private readonly engine = new Engine(
    (reason) => log.error(`The validator server failed, so each check starts Java for now: ${reason}`),
    () => readSettings().serverPort,
    (port) => {
      const wanted = readSettings().serverPort;
      const note = wanted && wanted !== port ? ` (port ${wanted} is not available)` : "";
      log.info(`The validator server is on http://127.0.0.1:${port}/${note}`);
    },
    undefined,
    () => this.changed.fire()
  );
  private readonly runs = new Map<string, AbortController>();
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly results = new Map<string, { version: number; at: number; state: State }>();
  private batch = new AbortController();
  private readonly keepAfterClose = new Set<string>();
  private readonly changed = new vscode.EventEmitter<void>();
  private failureShown = false;

  /** Fires when the state of any document changes, or the server starts or is ready. */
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

  /** Whether the document has no outcome to show because the server is still starting. */
  isWaitingForServer(document: vscode.TextDocument): boolean {
    return (
      isWaitingForServer(this.engine.startingSince, this.results.get(document.uri.toString()), document.version) &&
      // Validating the workspace uses the server in the other mode too, but the checks of a file do not.
      readSettings().validationMode === "server"
    );
  }

  /** Gets the server ready for the next check. Cheap when it is, so fine to call at every edit. */
  warmUp(): void {
    const { validationMode, javaPath } = readSettings();
    if (validationMode === "server") {
      void this.engine.warmUp(() => resolveRuntime(this.extensionPath, javaPath));
    }
  }

  /** Validates once typing pauses. */
  validateSoon(document: vscode.TextDocument): void {
    this.cancel(document);
    this.timers.set(
      document.uri.toString(),
      setTimeout(() => void this.validate(document), TYPING_PAUSE_MS)
    );
  }

  /** Checks a document as it is in the editor. */
  async validate(document: vscode.TextDocument): Promise<void> {
    const contentType = contentTypeOf(document, readSettings(document));
    if (!contentType) {
      return;
    }
    const key = document.uri.toString();
    this.cancel(document);
    const run = new AbortController();
    this.runs.set(key, run);
    const version = document.version;
    // Most checks are done before a spinner would be noticed.
    const spinner = setTimeout(() => this.setState(key, version, { kind: "running" }), SPINNER_DELAY_MS);
    try {
      const state = await this.check(document.uri, document.getText(), contentType, run.signal);
      if (state) {
        this.setState(key, version, state);
      }
    } finally {
      clearTimeout(spinner);
      if (this.runs.get(key) === run) {
        this.runs.delete(key);
      }
    }
  }

  /** Checks files that need not be open. Resolves with nothing when the validator failed or it was cancelled. */
  async validateFiles(
    uris: vscode.Uri[],
    cancelled: AbortSignal = new AbortController().signal,
    onProgress: (done: number) => void = () => undefined
  ): Promise<{ checked: number; withProblems: number } | undefined> {
    this.batch.abort();
    this.batch = new AbortController();
    const signal = AbortSignal.any([cancelled, this.batch.signal]);
    const queue = [...uris];
    let done = 0;
    let checked = 0;
    let withProblems = 0;
    let failed = false;
    const work = async () => {
      for (let uri = queue.shift(); uri && !signal.aborted; uri = queue.shift()) {
        const key = uri.toString();
        const open = vscode.workspace.textDocuments.find((document) => document.uri.toString() === key);
        let text: string;
        try {
          text = open?.getText() ?? Buffer.from(await vscode.workspace.fs.readFile(uri)).toString("utf8");
        } catch (error) {
          // Deleted since it was found, or not ours to read. The others can still be checked.
          log.error(`${uri.fsPath}: ${error instanceof Error ? error.message : error}`);
          onProgress(++done);
          continue;
        }
        const languageId = uri.path.endsWith(".css") ? "css" : "html";
        const contentType = contentTypeOf({ languageId, fileName: uri.path }, readSettings(uri));
        const state = contentType && (await this.check(uri, text, contentType, signal, "server"));
        if (state?.kind === "failed") {
          // The others would fail the same way.
          failed = true;
          queue.length = 0;
        } else if (state) {
          checked++;
          this.keepAfterClose.add(key);
          if (open) {
            this.setState(key, open.version, state);
          }
          withProblems += state.kind === "done" && state.errors + state.warnings + state.infos ? 1 : 0;
        }
        onProgress(++done);
      }
    };
    await Promise.all(Array.from({ length: FILES_AT_ONCE }, work));
    if (readSettings().validationMode === "singleRun") {
      this.engine.reset();
    }
    return failed || signal.aborted ? undefined : { checked, withProblems };
  }

  /** Checks a text and shows its problems. Resolves with nothing when cancelled. */
  private async check(
    uri: vscode.Uri,
    text: string,
    contentType: ContentType,
    signal: AbortSignal,
    mode?: ValidationMode
  ): Promise<State | undefined> {
    const settings = readSettings(uri);
    try {
      const started = Date.now();
      const runtime = resolveRuntime(this.extensionPath, settings.javaPath);
      const request = { ...settings, text, contentType, signal };
      const report = await this.engine.check(runtime, mode ?? settings.validationMode, request);
      const filterFile = await readFilterFile(uri, settings.filterFile);
      if (signal.aborted) {
        return undefined;
      }
      const { issues, ignored, invalidPatterns } = applyFilters(report.issues, text, settings, filterFile);
      for (const pattern of invalidPatterns) {
        log.error(`Not a valid regular expression: ${pattern}`);
      }
      log.debug(`${uri.fsPath}: ${issues.length} messages, ${ignored} ignored, in ${Date.now() - started} ms`);
      this.diagnostics.set(uri, issues.map(toDiagnostic));
      this.failureShown = false;
      return { kind: "done", ...countBySeverity(issues), ignored };
    } catch (error) {
      // Replaced by a newer run, or the document was closed.
      if (signal.aborted) {
        return undefined;
      }
      const reason = error instanceof Error ? error.message : String(error);
      this.reportFailure(uri, reason);
      return { kind: "failed", reason };
    }
  }

  /** Stops a running or planned check. Problems already shown stay until the next one. */
  cancel(document: vscode.TextDocument): void {
    const key = document.uri.toString();
    this.runs.get(key)?.abort();
    clearTimeout(this.timers.get(key));
    this.timers.delete(key);
  }

  /** For a closed document. Problems found by validating the workspace stay. */
  close(document: vscode.TextDocument): void {
    this.cancel(document);
    this.results.delete(document.uri.toString());
    if (!this.keepAfterClose.has(document.uri.toString())) {
      this.diagnostics.delete(document.uri);
    }
  }

  /** For files that are gone, or folders of them. */
  remove(uris: readonly vscode.Uri[]): void {
    const gone = uris.map(String);
    this.diagnostics.forEach((uri) => {
      if (gone.some((path) => uri.toString() === path || uri.toString().startsWith(`${path}/`))) {
        this.diagnostics.delete(uri);
        this.keepAfterClose.delete(uri.toString());
      }
    });
  }

  /** Forgets every document. Returns the files that validating the workspace had covered. */
  clear(): vscode.Uri[] {
    const covered = [...this.keepAfterClose].map((key) => vscode.Uri.parse(key, true));
    this.stopAll();
    this.engine.reset();
    this.results.clear();
    this.keepAfterClose.clear();
    this.diagnostics.clear();
    this.changed.fire();
    return covered;
  }

  dispose(): void {
    this.stopAll();
    this.engine.reset();
    this.diagnostics.dispose();
    this.changed.dispose();
  }

  private stopAll(): void {
    this.runs.forEach((run) => run.abort());
    this.batch.abort();
    this.timers.forEach((timer) => clearTimeout(timer));
    this.timers.clear();
  }

  private setState(key: string, version: number, state: State): void {
    this.results.set(key, { version, at: Date.now(), state });
    this.changed.fire();
  }

  /** Shows one popup until validation works again; the rest goes to the log. */
  private reportFailure(uri: vscode.Uri, reason: string): void {
    log.error(`${uri.fsPath}: ${reason}`);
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
export function filterFileUri(documentUri: vscode.Uri, filterFile: string): vscode.Uri | undefined {
  if (!filterFile) {
    return undefined;
  }
  const folder = vscode.workspace.getWorkspaceFolder(documentUri) ?? vscode.workspace.workspaceFolders?.[0];
  return path.isAbsolute(filterFile) || !folder
    ? vscode.Uri.file(filterFile)
    : vscode.Uri.joinPath(folder.uri, filterFile);
}

async function readFilterFile(documentUri: vscode.Uri, filterFile: string): Promise<string> {
  const uri = filterFileUri(documentUri, filterFile);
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
