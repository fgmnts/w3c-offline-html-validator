import { CheckRequest, runOnce } from "./cli";
import { Runtime } from "./runtime";
import { SharedServer } from "./server";
import { Report, parseReport } from "./vnu";

export type ValidationMode = "server" | "singleRun";

/** After the server fails, use single runs for this long before trying it again. */
const SERVER_RETRY_MS = 5 * 60_000;

const LANGUAGE_GUESS = /^This document appears to be written in/;

/** Checks documents, through the shared server or by starting Java for each check. */
export class Engine {
  private readonly server = new SharedServer();
  private serverBrokenUntil = 0;

  constructor(private readonly onServerFailure: (reason: string) => void = () => undefined) {}

  async check(runtime: Runtime, mode: ValidationMode, request: CheckRequest): Promise<Report> {
    if (mode === "singleRun") {
      this.server.disconnect();
    } else if (Date.now() >= this.serverBrokenUntil) {
      try {
        const report = parseReport(await this.server.check(runtime, request), request.text);
        if (request.contentType !== "text/html") {
          // Only the server says “XHTML element” here; ignore patterns must work in both modes.
          report.issues.forEach((issue) => (issue.message = issue.message.replace(/(XHTML|SVG) element “/g, "element “")));
        }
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
        this.serverBrokenUntil = Date.now() + SERVER_RETRY_MS;
        this.onServerFailure(error instanceof Error ? error.message : String(error));
      }
    }
    return parseReport(await runOnce(runtime, request), request.text);
  }

  /** Lets go of the server and forgives past failures. */
  reset(): void {
    this.server.disconnect();
    this.serverBrokenUntil = 0;
  }
}
