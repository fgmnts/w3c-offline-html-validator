import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { resolveRuntime } from "../../runtime";

const exe = process.platform === "win32" ? ".exe" : "";

function folderWithJava(...inside: string[]): string {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "runtime-"));
  fs.mkdirSync(path.join(folder, ...inside, "bin"), { recursive: true });
  fs.writeFileSync(path.join(folder, ...inside, "bin", `java${exe}`), "");
  return folder;
}

test("uses the bundled runtime when the package has one", () => {
  const extension = folderWithJava("validator", "runtime");
  const runtime = resolveRuntime(extension, "", undefined, {});
  assert.equal(runtime.java, path.join(extension, "validator", "runtime", "bin", `java${exe}`));
  assert.equal(runtime.jar, path.join(extension, "validator", "vnu.jar"));
  assert.equal(runtime.bundled, true);
});

test("a configured Java wins, as an executable or as a JAVA_HOME folder", () => {
  const extension = folderWithJava("validator", "runtime");
  assert.equal(resolveRuntime(extension, "/opt/java").java, "/opt/java");
  const home = folderWithJava();
  assert.equal(resolveRuntime(extension, home).java, path.join(home, "bin", `java${exe}`));
  assert.equal(resolveRuntime(extension, home).bundled, false);
});

test("without a bundled runtime, falls back to JAVA_HOME and then the PATH", () => {
  const extension = fs.mkdtempSync(path.join(os.tmpdir(), "empty-"));
  const home = folderWithJava();
  assert.equal(resolveRuntime(extension, "", undefined, { JAVA_HOME: home }).java, path.join(home, "bin", `java${exe}`));
  assert.equal(resolveRuntime(extension, "", undefined, {}).java, "java");
});

test("repairs a bundled runtime that is not executable", { skip: process.platform === "win32" }, () => {
  const { java } = resolveRuntime(folderWithJava("validator", "runtime"), "");
  assert.equal(fs.statSync(java).mode & 0o777, 0o755);
});
