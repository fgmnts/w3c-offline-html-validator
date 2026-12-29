import * as fs from "fs";
import * as path from "path";

/**
 * For every start of the checker. It guesses the language of a document from
 * random samples, so without a fixed seed the same text can get another answer.
 */
export const CHECKER_JAVA_ARGS = ["-Dnu.validator.checker.langDetectionSeed=1"];

export interface Runtime {
  java: string;
  jar: string;
  /** False when the user's own Java is used, which may be missing or too old. */
  bundled: boolean;
}

const exe = process.platform === "win32" ? ".exe" : "";

/** Repairs a runtime that lost its executable bit on the way, for example when packaged on Windows. */
function makeExecutable(file: string): void {
  if (process.platform === "win32") {
    return;
  }
  try {
    fs.accessSync(file, fs.constants.X_OK);
  } catch {
    try {
      fs.chmodSync(file, 0o755);
    } catch {
      // Not our file to change; starting Java will report the problem.
    }
  }
}

/**
 * Picks the Java to run vnu.jar with: the configured one, else the runtime in
 * this package, else JAVA_HOME, else whatever `java` is on the PATH.
 */
export function resolveRuntime(
  extensionPath: string,
  javaPath: string,
  env: NodeJS.ProcessEnv = process.env
): Runtime {
  const jar = path.join(extensionPath, "validator", "vnu.jar");
  const configured = javaPath.trim();
  if (configured) {
    const inHome = path.join(configured, "bin", `java${exe}`);
    return { java: fs.existsSync(inHome) ? inHome : configured, jar, bundled: false };
  }
  const bundled = path.join(extensionPath, "validator", "runtime", "bin", `java${exe}`);
  if (fs.existsSync(bundled)) {
    makeExecutable(bundled);
    return { java: bundled, jar, bundled: true };
  }
  const fromEnv = env.JAVA_HOME && path.join(env.JAVA_HOME, "bin", `java${exe}`);
  return { java: fromEnv && fs.existsSync(fromEnv) ? fromEnv : "java", jar, bundled: false };
}
