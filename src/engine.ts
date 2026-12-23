import { CheckRequest, runOnce } from "./cli";
import { Runtime } from "./runtime";
import { SharedServer } from "./server";
import { Report, parseReport } from "./vnu";

export type ValidationMode = "server" | "singleRun";

/** After the server fails, use single runs for this long before trying it again. */
const SERVER_RETRY_MS = 5 * 60_000;

const LANGUAGE_GUESS = /^This document appears to be written in/;

/** Evens out where the two modes word the same message differently, so ignore patterns work in both. */
function readReport(output: string, { text, contentType }: CheckRequest): Report {
  const report = parseReport(output, text);
  if (contentType !== "text/html") {
    for (const issue of report.issues) {
      issue.message = issue.message
        .replace(/(XHTML|SVG) element “/g, "element “")
        .replace(contentType === "text/css" ? /^CSS: / : /$^/, "");
    }
  }
  return report;
}

/** Checks documents, through the shared server or by starting Java for each check. */
export class Engine {
  private readonly server: SharedServer;
  private serverBrokenUntil = 0;
  private warming = new AbortController();

  constructor(
    private readonly onServerFailure: (reason: string) => void = () => undefined,
    preferredPort?: () => number,
    onServerReady?: (port: number) => void
  ) {
    this.server = new SharedServer(undefined, undefined, preferredPort, onServerReady);
  }

  /** Gets the server ready, so the next check does not have to wait for it. */
  async warmUp(runtime: () => Runtime): Promise<void> {
    if (Date.now() < this.serverBrokenUntil) {
      return;
    }
    const { signal } = this.warming;
    try {
      await this.server.warmUp(runtime, signal);
    } catch (error) {
      if (!signal.aborted) {
        this.serverFailed(error);
      }
    }
  }

  async check(runtime: Runtime, mode: ValidationMode, request: CheckRequest): Promise<Report> {
    if (mode === "singleRun") {
      this.server.disconnect();
    } else if (Date.now() >= this.serverBrokenUntil) {
      try {
        const report = readReport(await this.server.check(runtime, request), request);
        // The server always streams. Where that makes the parser give up, only a single run can read on.
        if (!(report.incomplete && request.noStream && request.contentType === "text/html")) {
          // It also always guesses the language.
          return request.noLangDetect
            ? { ...report, issues: report.issues.filter((issue) => !LANGUAGE_GUESS.test(issue.message)) }
            : report;
        }
      } catch (error) {
        if (request.signal.aborted) {
          throw error;
        }
        this.serverFailed(error);
      }
    }
    return readReport(await runOnce(runtime, request), request);
  }

  private serverFailed(error: unknown): void {
    this.serverBrokenUntil = Date.now() + SERVER_RETRY_MS;
    this.onServerFailure(error instanceof Error ? error.message : String(error));
  }

  /** Lets go of the server and forgives past failures. */
  reset(): void {
    this.warming.abort();
    this.warming = new AbortController();
    this.server.disconnect();
    this.serverBrokenUntil = 0;
  }
}
