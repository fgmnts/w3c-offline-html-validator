// Unpacks a .vsix and validates a document with exactly what is inside it.
// Usage: node scripts/smoke-test.mjs <file.vsix> [--system-java]
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const vsix = path.resolve(process.argv[2]);
const systemJava = process.argv.includes("--system-java");
const dir = mkdtempSync(path.join(tmpdir(), "vsix-"));
try {
  if (process.platform === "win32") {
    execFileSync(path.join(process.env.SystemRoot, "System32", "tar.exe"), ["-xf", vsix, "-C", dir]);
  } else {
    execFileSync("unzip", ["-q", vsix, "-d", dir]);
  }
  const validator = path.join(dir, "extension", "validator");
  const bundled = path.join(validator, "runtime", "bin", process.platform === "win32" ? "java.exe" : "java");
  if (existsSync(bundled) === systemJava) {
    throw new Error(systemJava ? "The universal package must not contain a runtime" : "The package has no runtime");
  }
  // The .vsix must carry the executable bit; it gets lost when macOS or Linux is packaged on Windows.
  if (!systemJava && process.platform !== "win32" && (statSync(bundled).mode & 0o111) !== 0o111) {
    throw new Error("The packaged java is not executable");
  }
  if (!existsSync(path.join(dir, "extension", "out", "extension.js"))) {
    throw new Error("out/extension.js is missing");
  }
  for (const license of ["LICENSE.txt", "validator/LICENSE-vnu.txt"]) {
    if (!existsSync(path.join(dir, "extension", license))) {
      throw new Error(`${license} is missing`);
    }
  }
  const unwanted = readdirSync(path.join(dir, "extension")).filter((name) =>
    ["src", "node_modules", "scripts", "test", ".github"].includes(name)
  );
  if (unwanted.length) {
    throw new Error(`Development files in the package: ${unwanted}`);
  }

  const output = execFileSync(
    systemJava ? "java" : bundled,
    ["-jar", path.join(validator, "vnu.jar"), "--format", "json", "--stdout", "--exit-zero-always", "-"],
    { input: "<!DOCTYPE html><html lang=en><title>x</title><img src=a.png>", encoding: "utf8" }
  );
  const { version, messages } = JSON.parse(output);
  if (!messages.some((message) => message.type === "error" && message.message.includes("alt"))) {
    throw new Error(`Expected a missing-alt error, got: ${output}`);
  }
  console.log(`OK: ${path.basename(vsix)} validates with vnu ${version}`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
