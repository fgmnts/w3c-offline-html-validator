import * as assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import * as fs from "node:fs";
import * as http from "node:http";
import { AddressInfo } from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { bundledVersion, removeOldDownloads } from "../../bundledChecker";
import { CheckRequest, runOnce } from "../../cli";
import { resolveRuntime } from "../../runtime";
import { SharedServer } from "../../server";

const root = path.join(__dirname, "..", "..", "..");

/** The extension's own storage folder, as 0.2.x left it, with something else next to the downloads. */
function storageWithDownload() {
  const storage = fs.mkdtempSync(path.join(os.tmpdir(), "storage-"));
  const download = path.join(storage, "vnu", "99.1.1");
  fs.mkdirSync(download, { recursive: true });
  fs.writeFileSync(path.join(download, "vnu.jar"), "not a jar");
  fs.writeFileSync(path.join(storage, "other"), "");
  return { storage, download };
}

test("removes what 0.2.x downloaded, and nothing else", async () => {
  const { storage } = storageWithDownload();
  await removeOldDownloads(storage);
  assert.deepEqual(fs.readdirSync(storage), ["other"]);
  await removeOldDownloads(storage);
  await removeOldDownloads(path.join(storage, "missing"));
});

/** Makes a folder impossible to remove, and resolves with how to undo that. */
async function lock(folder: string): Promise<() => Promise<unknown>> {
  if (process.platform !== "win32") {
    fs.chmodSync(folder, 0o500);
    return async () => fs.chmodSync(folder, 0o700);
  }
  // Windows keeps a folder that a program runs in, like it keeps a jar that a server uses.
  const program = spawn(process.execPath, ["-e", "console.log(1); setInterval(() => {}, 1000)"], { cwd: folder });
  await once(program.stdout, "data");
  return () => {
    const stopped = once(program, "exit");
    program.kill();
    return stopped;
  };
}

test("carries on when a download is locked, and removes it the next time", async () => {
  const { storage, download } = storageWithDownload();
  const unlock = await lock(download);
  try {
    await removeOldDownloads(storage);
    assert.ok(fs.existsSync(download));
  } finally {
    await unlock();
  }
  await removeOldDownloads(storage);
  assert.deepEqual(fs.readdirSync(storage), ["other"]);
});

test("knows the version of the checker in the package", () => {
  assert.match(bundledVersion(root), /^\d+\.\d+\.\d+$/);
});

test("the extension has no code to reach another computer", () => {
  const out = path.join(root, "out");
  for (const file of fs.readdirSync(out).filter((name) => name.endsWith(".js"))) {
    const code = fs.readFileSync(path.join(out, file), "utf8");
    assert.doesNotMatch(code, /\bfetch\(|WebSocket|require\("(node:)?(https|http2|tls|dgram|dns)"\)/, file);
    for (const [, host] of code.matchAll(/\bhost: ([^,}]+)/g)) {
      assert.equal(host.trim(), '"127.0.0.1"', file);
    }
  }
});

test("the checker does not fetch what a document points to", async () => {
  process.env.XDG_RUNTIME_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "x-"));
  const requests: string[] = [];
  const website = http.createServer(({ url }, response) => {
    requests.push(String(url));
    response.end();
  });
  await new Promise<void>((resolve) => website.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(website.address() as AddressInfo).port}`;
  const documents: Pick<CheckRequest, "contentType" | "text">[] = [
    {
      contentType: "application/xhtml+xml",
      text: `<!DOCTYPE html SYSTEM "${url}/dtd" [<!ENTITY e SYSTEM "${url}/entity">]>
<html xmlns="http://www.w3.org/1999/xhtml" lang="en"><head><title>x</title></head><body>&e;</body></html>`,
    },
    {
      contentType: "text/html",
      text: `<!DOCTYPE html><html lang="en"><head><title>x</title><link rel="stylesheet" href="${url}/link">
<style>@import url("${url}/import");</style></head><body><img src="${url}/image" alt="x"></body></html>`,
    },
  ];
  const runtime = resolveRuntime(root, "");
  const server = new SharedServer(60_000, 200);
  for (const document of documents) {
    const request = { ...document, noStream: true, noLangDetect: true, signal: new AbortController().signal };
    for (const output of [await runOnce(runtime, request), await server.check(runtime, request)]) {
      assert.ok(JSON.parse(output).messages);
    }
  }
  server.disconnect();
  website.close();
  assert.deepEqual(requests, []);
});
