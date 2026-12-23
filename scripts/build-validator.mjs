// Fills validator/ with what a package ships: vnu.jar plus, unless --jar-only
// is given, a trimmed Java runtime for the machine this script runs on.
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const target = path.join(root, "validator");
const vnuPackage = path.join(root, "node_modules", "vnu-jar");
const exe = process.platform === "win32" ? ".exe" : "";

// What vnu.jar needs (from jdeps), plus elliptic-curve crypto and sun.misc.Unsafe.
const modules = [
  "java.base",
  "java.datatransfer",
  "java.desktop",
  "java.logging",
  "java.management",
  "java.naming",
  "java.security.jgss",
  "java.sql",
  "java.xml",
  "jdk.crypto.ec",
  "jdk.unsupported",
];

rmSync(target, { recursive: true, force: true });
mkdirSync(target);

copyFileSync(path.join(vnuPackage, "build", "dist", "vnu.jar"), path.join(target, "vnu.jar"));
copyFileSync(path.join(vnuPackage, "LICENSE"), path.join(target, "LICENSE-vnu.txt"));
const { version } = JSON.parse(readFileSync(path.join(vnuPackage, "package.json"), "utf8"));
writeFileSync(path.join(target, "vnu.json"), JSON.stringify({ version }) + "\n");
console.log(`vnu.jar ${version}`);

if (!process.argv.includes("--jar-only")) {
  const javaHome = process.env.JAVA_HOME;
  if (!javaHome || !existsSync(path.join(javaHome, "bin", `jlink${exe}`))) {
    console.error("JAVA_HOME must point to a JDK (17 or newer) with jlink. Use --jar-only to skip the runtime.");
    process.exit(1);
  }
  const runtime = path.join(target, "runtime");
  execFileSync(
    path.join(javaHome, "bin", `jlink${exe}`),
    [
      "--add-modules", modules.join(","),
      "--strip-debug", "--no-header-files", "--no-man-pages",
      "--compress", "zip-6",
      "--output", runtime,
    ],
    { stdio: "inherit" }
  );
  // jlink links identical licence files to each other, and a VSIX cannot hold symlinks.
  const legal = path.join(runtime, "legal");
  cpSync(legal, `${legal}-copy`, { recursive: true, dereference: true });
  rmSync(legal, { recursive: true, force: true });
  cpSync(`${legal}-copy`, legal, { recursive: true });
  rmSync(`${legal}-copy`, { recursive: true, force: true });
  if (process.platform !== "win32") {
    for (const program of ["bin/java", "bin/keytool", "lib/jspawnhelper"]) {
      if (existsSync(path.join(runtime, program))) {
        chmodSync(path.join(runtime, program), 0o755);
      }
    }
  }
  execFileSync(path.join(runtime, "bin", `java${exe}`), ["-version"], { stdio: "inherit" });
}
