import * as fs from "fs";
import * as path from "path";

export interface Runtime {
  java: string;
  jar: string;
  /** False when the user's own Java is used, which may be missing or too old. */
  bundled: boolean;
}

const exe = process.platform === "win32" ? ".exe" : "";

/**
 * Picks the Java to run vnu.jar with: the configured one, else the runtime in
 * this package, else JAVA_HOME, else whatever `java` is on the PATH.
 */
export function resolveRuntime(
  extensionPath: string,
  javaPath: string,
  jar = path.join(extensionPath, "validator", "vnu.jar"),
  env: NodeJS.ProcessEnv = process.env
): Runtime {
  const configured = javaPath.trim();
  if (configured) {
    const inHome = path.join(configured, "bin", `java${exe}`);
    return { java: fs.existsSync(inHome) ? inHome : configured, jar, bundled: false };
  }
  const bundled = path.join(extensionPath, "validator", "runtime", "bin", `java${exe}`);
  if (fs.existsSync(bundled)) {
    return { java: bundled, jar, bundled: true };
  }
  const fromEnv = env.JAVA_HOME && path.join(env.JAVA_HOME, "bin", `java${exe}`);
  return { java: fromEnv && fs.existsSync(fromEnv) ? fromEnv : "java", jar, bundled: false };
}
