import * as assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import * as http from "node:http";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { CheckRequest } from "../../cli";
import { Engine } from "../../engine";
import { resolveRuntime } from "../../runtime";
import { SharedServer } from "../../server";
import { hostAddress } from "../../serverProtocol";
import { parseReport } from "../../vnu";

// Keeps these tests away from a server that a real editor is using.
process.env.XDG_RUNTIME_DIR = mkdtempSync(path.join(os.tmpdir(), "x-"));

const runtime = resolveRuntime(path.join(__dirname, "..", "..", ".."), "");
const page = (body: string, lang = "en") =>
  `<!DOCTYPE html>\n<html lang="${lang}">\n<head><title>é</title></head>\n<body>\n${body}\n</body>\n</html>\n`;
const request = (text: string, changes: Partial<CheckRequest> = {}): CheckRequest => ({
  text, contentType: "text/html", noStream: true, noLangDetect: true, signal: new AbortController().signal, ...changes,
});
const messages = (output: string, text: string) => parseReport(output, text).issues.map((issue) => issue.message);

/** Asks the host for its port, like another window would; undefined when no host is running. */
function runningPort(preferred = 0): Promise<number | undefined> {
  return new Promise((resolve) => {
    const socket = net.connect(hostAddress(runtime, preferred));
    socket.on("data", (data) => {
      socket.destroy();
      resolve(JSON.parse(String(data)).port);
    });
    socket.on("error", () => resolve(undefined));
  });
}

async function untilStopped(preferred = 0): Promise<void> {
  // Asking for the port counts as a window, so leave the host alone in between.
  for (let i = 0; i < 20 && (await runningPort(preferred)) !== undefined; i++) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  assert.equal(await runningPort(preferred), undefined);
}

test("windows share one server, which stops after the last one leaves", async () => {
  const windows = [1, 2, 3].map(() => new SharedServer(60_000, 300));
  const text = page('<img src="a.png">');
  // All at once, so they race to start it.
  const outputs = await Promise.all(windows.map((window) => window.check(runtime, request(text))));
  for (const output of outputs) {
    assert.match(messages(output, text).join(), /“alt”/);
  }
  const port = await runningPort();
  assert.ok(port);

  windows[0].disconnect();
  windows[1].disconnect();
  await new Promise((resolve) => setTimeout(resolve, 600));
  await windows[2].check(runtime, request(text));
  assert.equal(await runningPort(), port, "the server must stay while a window uses it");

  windows[2].disconnect();
  await untilStopped();

  // And it starts again when needed.
  await windows[0].check(runtime, request(text));
  windows[0].disconnect();
  await untilStopped();
});

test("an idle window lets go by itself", async () => {
  const window = new SharedServer(200, 200);
  await window.check(runtime, request(page("")));
  await untilStopped();
});

test("warming up starts the server once, and checks use it", async () => {
  const ports: number[] = [];
  const window = new SharedServer(60_000, 200, () => 0, (port) => ports.push(port));
  let starts = 0;
  const warmUp = () => window.warmUp(() => (starts++, runtime), new AbortController().signal);
  await Promise.all([warmUp(), warmUp(), warmUp()]);
  await warmUp();
  assert.equal(starts, 1);

  await window.check(runtime, request(page("")));
  assert.deepEqual(ports, [await runningPort()]);
  window.disconnect();
  await untilStopped();
});

test("uses the preferred port, or another one when it is taken", async () => {
  const other = net.createServer();
  await new Promise<void>((resolve) => other.listen(0, "127.0.0.1", resolve));
  const { port: preferred } = other.address() as net.AddressInfo;
  const portUsed = async () => {
    const window = new SharedServer(60_000, 300, () => preferred);
    await window.check(runtime, request(page("")));
    const port = await runningPort(preferred);
    window.disconnect();
    await untilStopped(preferred);
    return port;
  };
  try {
    assert.notEqual(await portUsed(), preferred);
  } finally {
    await new Promise((resolve) => other.close(resolve));
  }
  assert.equal(await portUsed(), preferred);
});

test("the server and a single run report the same", async () => {
  const engine = new Engine((reason) => assert.fail(reason));
  const dutch = "<p>Dit is een vrij lange Nederlandse tekst over fietsen in de stad, zodat de taal goed herkend kan worden door de validator en er een melding komt.</p>".repeat(20);
  const requests = [
    request(page('<section><p>a</p></section>\n<img src="a.png">\n<style>a { colr: red }</style>')),
    request(page('<table>stray<tr><td>a</td></tr></table>\n<img src="a.png">')),
    request(page(dutch)),
    request(page(dutch), { noLangDetect: false }),
    request('<html xmlns="http://www.w3.org/1999/xhtml"><head><title>x</title></head><body><p foo="1">a</p></body></html>', {
      contentType: "application/xhtml+xml",
    }),
    request("body { colr: red }\n.a { width: 10xx; }\n", { contentType: "text/css" }),
    request('<svg xmlns="http://www.w3.org/2000/svg"><rect foo="1" width="1" height="1"/></svg>', { contentType: "image/svg+xml" }),
  ];
  try {
    await Promise.all(
      requests.map(async (item) => {
        const [server, single] = await Promise.all([
          engine.check(runtime, "server", item),
          new Engine().check(runtime, "singleRun", item),
        ]);
        assert.deepEqual(server.issues, single.issues);
        assert.equal(server.incomplete, false);
        assert.ok(item.text.includes(dutch) && item.noLangDetect ? !server.issues.length : server.issues.length);
      })
    );
  } finally {
    engine.reset();
  }
});

test("guesses the language of the same text the same way every time", async () => {
  const engine = new Engine((reason) => assert.fail(reason));
  // Two languages, so the guess is a close call.
  const mixed = "<p>Dit is een korte tekst over fietsen in de stad.</p><p>This is a short text about riding bikes.</p><p>De winkel is open.</p>".repeat(20);
  const item = request(page(mixed), { noLangDetect: false });
  try {
    const reports = await Promise.all([
      ...Array.from({ length: 12 }, () => engine.check(runtime, "server", item)),
      new Engine().check(runtime, "singleRun", item),
    ]);
    for (const { issues } of reports) {
      assert.deepEqual(issues, reports[0].issues);
    }
  } finally {
    engine.reset();
  }
});

test("falls back to single runs when the server cannot start", async () => {
  const reasons: string[] = [];
  const engine = new Engine((reason) => reasons.push(reason));
  const broken = { ...runtime, java: "/does/not/exist/java", bundled: false };
  await assert.rejects(engine.check(broken, "server", request("")), /Install Java 17 or newer/);
  assert.equal(reasons.length, 1);
  await assert.rejects(engine.check(broken, "server", request("")), /Install Java 17 or newer/);
  assert.equal(reasons.length, 1, "it must not try the server again right away");
  engine.reset();
});

test("a cancelled check rejects and leaves the server usable", async () => {
  const server = new SharedServer();
  const run = new AbortController();
  const cancelled = server.check(runtime, request(page(""), { signal: run.signal }));
  run.abort();
  await assert.rejects(cancelled);
  assert.ok(await server.check(runtime, request(page(""))));
  server.disconnect();
});

test("refuses to run a server with an unsafe checker, and uses single runs instead", async () => {
  const folder = mkdtempSync(path.join(os.tmpdir(), "vnu-"));
  const jarOf = (name: string, version?: string) => {
    const jar = path.join(folder, name, "vnu.jar");
    mkdirSync(path.dirname(jar));
    writeFileSync(jar, "");
    if (version) {
      writeFileSync(path.join(folder, name, "vnu.json"), JSON.stringify({ version }));
    }
    return jar;
  };
  // One that came with the extension, a downloaded one, and one nobody knows.
  for (const jar of [jarOf("validator", "26.12.12"), jarOf("26.12.21"), jarOf("unknown")]) {
    await assert.rejects(new SharedServer().check({ ...runtime, jar }, request("")), /security problem.*Update Validator Now/);
  }

  const reasons: string[] = [];
  const engine = new Engine((reason) => reasons.push(reason));
  // The empty jar cannot run, but the error shows that a single run was tried.
  await assert.rejects(engine.check({ ...runtime, jar: jarOf("26.12.12") }, "server", request("")), /stopped with code/);
  assert.match(reasons.join(), /^Checker 26\.12\.12 has a known security problem/);
  engine.reset();
});

test("the server does not accept a schema from a request", async () => {
  const window = new SharedServer(60_000, 200);
  await window.check(runtime, request(page("")));
  const port = await runningPort();
  // Harmless, but a server that compiles this would compile a dangerous one too (CVE-2026-161211).
  const schema = "data:application/relax-ng-compact-syntax,element%20x%20%7B%20empty%20%7D";
  const answer = await new Promise<string>((resolve, reject) => {
    const post = http.request(
      {
        host: "127.0.0.1", port, method: "POST", path: `/?out=json&schema=${encodeURIComponent(schema)}`,
        headers: { "Content-Type": "text/html; charset=utf-8", "User-Agent": "test" },
      },
      (response) => {
        let text = "";
        response.on("data", (chunk) => (text += chunk));
        response.on("end", () => resolve(text));
      }
    );
    post.on("error", reject);
    post.end(page(""));
  });
  window.disconnect();
  assert.match(answer, /Only built-in schemas are supported/);
});
