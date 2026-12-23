import { spawn } from "child_process";
import { mkdtemp, rm, writeFile } from "fs/promises";
import { tmpdir } from "os";
import * as path from "path";
import { ContentType } from "./contentType";
import { CHECKER_JAVA_ARGS, Runtime } from "./runtime";

export interface CheckRequest {
  text: string;
  contentType: ContentType;
  noStream: boolean;
  noLangDetect: boolean;
  signal: AbortSignal;
}

const TIMEOUT_MS = 30_000;

/** Starts Java for one check and resolves with the checker's JSON output. */
export async function runOnce(runtime: Runtime, request: CheckRequest): Promise<string> {
  const args = [
    ...CHECKER_JAVA_ARGS,
    "-jar", runtime.jar,
    "--format", "json",
    "--stdout",
    "--exit-zero-always",
    ...(request.noStream ? ["--no-stream"] : []),
    ...(request.noLangDetect ? ["--no-langdetect"] : []),
  ];
  const stdinArgs: Partial<Record<ContentType, string[]>> = {
    "text/html": ["-"],
    "text/css": ["--css", "-"],
    "image/svg+xml": ["--svg", "-"],
  };
  const fromStdin = stdinArgs[request.contentType];
  if (fromStdin) {
    return runJava(runtime, [...args, ...fromStdin], request.signal, request.text);
  }
  // The checker only reads XHTML as such when the file extension says so.
  const folder = await mkdtemp(path.join(tmpdir(), "w3c-validator-"));
  try {
    const file = path.join(folder, "document.xhtml");
    await writeFile(file, request.text);
    return await runJava(runtime, [...args, file], request.signal);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/** Runs Java to completion and resolves with its stdout. */
export function runJava(runtime: Runtime, args: string[], signal: AbortSignal, input = ""): Promise<string> {
  return new Promise((resolve, reject) => {
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    const child = spawn(runtime.java, args, { signal: AbortSignal.any([signal, timeout]), windowsHide: true });
    const stdout: Buffer[] = [];
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk));
    child.on("error", (error) => {
      if (signal.aborted) {
        reject(error);
      } else if (timeout.aborted) {
        reject(new Error(`Validation timed out after ${TIMEOUT_MS / 1000} seconds`));
      } else {
        reject(new Error(describeStartError(runtime, error)));
      }
    });
    child.on("close", (code) => {
      if (code === 0) {
        resolve(Buffer.concat(stdout).toString("utf8"));
      } else {
        reject(new Error(describeExit(runtime, code, stderr)));
      }
    });
    // Java may exit before reading everything; the exit code tells that story.
    child.stdin.on("error", () => undefined);
    child.stdin.end(input);
  });
}

const JAVA_HINT = "Install Java 17 or newer, or set OfflineW3cHTMLValidator.javaPath.";

function describeStartError(runtime: Runtime, error: Error): string {
  const problem = `Could not start Java (${runtime.java}): ${error.message}.`;
  return runtime.bundled ? problem : `${problem} ${JAVA_HINT}`;
}

function describeExit(runtime: Runtime, code: number | null, stderr: string): string {
  if (stderr.includes("UnsupportedClassVersionError") || stderr.includes("Unable to locate a Java Runtime")) {
    return `No suitable Java found (${runtime.java}). ${JAVA_HINT}`;
  }
  return `The validator stopped with code ${code}: ${stderr.trim().slice(0, 500)}`;
}
