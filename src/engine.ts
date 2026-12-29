import { CheckRequest, runOnce } from "./cli";
import { Runtime } from "./runtime";
import { Disconnected, SharedServer } from "./server";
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

/** The server got ready, or the check was over, before the single run began. */
class NotNeeded extends Error {}

/** Checks documents, through the shared server or by starting Java for each check. */
export class Engine {
  private readonly server: SharedServer;
  private serverBrokenUntil = 0;
  private warming = new AbortController();
  private lastTurn: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly onServerFailure: (reason: string) => void = () => undefined,
    preferredPort?: () => number,
    onServerReady?: (port: number) => void,
    headStartMs?: number,
    onStartingChange?: () => void
  ) {
    this.server = new SharedServer(undefined, undefined, preferredPort, onServerReady, headStartMs, onStartingChange);
  }

  /** Since when the server has been starting, or undefined when there is nothing to wait for. */
  get startingSince(): number | undefined {
    return this.server.startingSince;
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
      return this.checkWithServer(runtime, request);
    }
    return readReport(await runOnce(runtime, request), request);
  }

  /**
   * Uses the server. While that is slow to start, a single run checks the same
   * text, and the first one with a result stops the other.
   */
  private async checkWithServer(runtime: Runtime, request: CheckRequest): Promise<Report> {
    const finished = new AbortController();
    const signal = AbortSignal.any([request.signal, finished.signal]);
    const ownRequest = { ...request, signal };
    const runSingle = async () => readReport(await runOnce(runtime, ownRequest), request);
    let meanwhile: Promise<Report> = Promise.reject(new NotNeeded());
    meanwhile.catch(() => undefined);

    const onlyServer = async (onSlowStart: () => void) => {
      let report: Report;
      try {
        report = readReport(await this.server.check(runtime, ownRequest, onSlowStart), request);
      } catch (error) {
        // Not a failure when it was us who stopped waiting for it.
        if (!(error instanceof Disconnected || (signal.aborted && (error as Error).name === "AbortError"))) {
          this.serverFailed(error);
        }
        return undefined;
      }
      // The server always streams. Where that makes the parser give up, only a single run can read on.
      if (report.incomplete && request.noStream && request.contentType === "text/html") {
        return undefined;
      }
      // It also always guesses the language.
      return request.noLangDetect
        ? { ...report, issues: report.issues.filter((issue) => !LANGUAGE_GUESS.test(issue.message)) }
        : report;
    };

    try {
      return await new Promise<Report>((resolve, reject) => {
        const cancel = () => reject(new Error("The check was cancelled"));
        if (signal.aborted) {
          return cancel();
        }
        signal.addEventListener("abort", cancel, { once: true });
        const fromServer = onlyServer(() => {
          if (!signal.aborted) {
            meanwhile = this.inTurn(runSingle, signal);
            // When this fails, the server may still manage.
            meanwhile.then(resolve, () => undefined);
          }
        });
        fromServer
          .then((report) => {
            if (report || signal.aborted) {
              return report!;
            }
            return meanwhile.catch((error) => (error instanceof NotNeeded ? runSingle() : Promise.reject(error)));
          })
          .then(resolve, reject);
      });
    } finally {
      finished.abort();
    }
  }

  /** One at a time, so many files at once do not each start Java while the server needs the computer too. */
  private inTurn<T>(run: () => Promise<T>, signal: AbortSignal): Promise<T> {
    const turn = this.lastTurn.then(() => {
      if (signal.aborted || this.server.isReady) {
        throw new NotNeeded();
      }
      return run();
    });
    this.lastTurn = turn.catch(() => undefined);
    return turn;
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
