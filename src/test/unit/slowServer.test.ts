import * as assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import * as http from "node:http";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { TestContext, test } from "node:test";
import * as cli from "../../cli";
import { CheckRequest } from "../../cli";
import { Engine } from "../../engine";
import { resolveRuntime } from "../../runtime";
import { HostMessage, hostAddress } from "../../serverProtocol";
import { Report } from "../../vnu";

process.env.XDG_RUNTIME_DIR = mkdtempSync(path.join(os.tmpdir(), "x-"));

const HEAD_START_MS = 100;
const runtime = resolveRuntime(path.join(__dirname, "..", "..", ".."), "");
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const answer = (message: string) => JSON.stringify({ messages: [{ type: "error", message }] });
const messages = (report: Report) => report.issues.map(({ message }) => message);
const request = (text: string, signal = new AbortController().signal): CheckRequest => ({
  text, contentType: "text/html", noStream: true, noLangDetect: true, signal,
});

interface SingleRun {
  text: string;
  signal: AbortSignal;
  finish: () => void;
  fail: () => void;
}

// Windows has no folder for its pipes, so another port keeps each test on a host of its own.
let lastPort = 1000;

/** An engine whose server only gets ready when the test says so, and whose single runs the test can see and end. */
async function slowServer(t: TestContext, headStart = HEAD_START_MS) {
  const preferred = ++lastPort;
  const windows = new Set<net.Socket>();
  let message: HostMessage | undefined;
  const host = net.createServer((socket) => {
    windows.add(socket);
    socket.on("error", () => undefined);
    socket.on("close", () => windows.delete(socket));
    socket.resume();
    if (message) {
      socket.write(`${JSON.stringify(message)}\n`);
    }
  });
  await new Promise<void>((resolve) => host.listen(hostAddress(runtime, preferred), resolve));

  const checked: string[] = [];
  const checker = http.createServer((incoming, response) => {
    let text = "";
    incoming.on("data", (chunk) => (text += chunk));
    incoming.on("end", () => {
      checked.push(text);
      response.end(answer(`server: ${text}`));
    });
  });
  await new Promise<void>((resolve) => checker.listen(0, "127.0.0.1", resolve));

  const runs: SingleRun[] = [];
  t.mock.method(cli, "runOnce", (_: unknown, { text, signal }: CheckRequest) =>
    new Promise<string>((resolve, reject) => {
      signal.addEventListener("abort", () => reject(new Error("aborted")));
      runs.push({ text, signal, finish: () => resolve(answer(`single: ${text}`)), fail: () => reject(new Error("no Java")) });
    })
  );

  const failures: string[] = [];
  const engine = new Engine((reason) => failures.push(reason), () => preferred, undefined, headStart);
  t.after(() => {
    engine.reset();
    windows.forEach((socket) => socket.destroy());
    host.close();
    checker.close();
  });
  const announce = (result: HostMessage) => {
    message = result;
    windows.forEach((socket) => socket.write(`${JSON.stringify(result)}\n`));
  };
  return {
    engine, runs, checked, failures, windows,
    check: (text: string, signal?: AbortSignal) => engine.check(runtime, "server", request(text, signal)),
    ready: () => announce({ port: (checker.address() as net.AddressInfo).port }),
    fail: () => announce({ error: "too slow" }),
  };
}

test("a check does not wait for a server that starts slowly", async (t) => {
  const { check, runs, ready, checked, failures } = await slowServer(t);
  const first = check("a");
  await pause(HEAD_START_MS / 2);
  assert.equal(runs.length, 0, "the server gets a head start");
  await pause(HEAD_START_MS);
  assert.equal(runs.length, 1);
  runs[0].finish();
  assert.deepEqual(messages(await first), ["single: a"]);

  // The head start counts from the start of the server, not from each check.
  const second = check("b");
  await pause(HEAD_START_MS / 2);
  assert.equal(runs.length, 2);
  runs[1].finish();
  await second;

  ready();
  await pause(50);
  assert.deepEqual(checked, [], "the server must not check what already has a result");
  assert.deepEqual(messages(await check("c")), ["server: c"]);
  await pause(HEAD_START_MS * 2);
  assert.equal(runs.length, 2, "a server that is ready needs no single runs");
  assert.deepEqual(failures, []);
});

test("no single run when the server is ready in time", async (t) => {
  const { check, runs, ready } = await slowServer(t);
  const reports = Promise.all(["a", "b", "c"].map((text) => check(text)));
  await pause(HEAD_START_MS / 2);
  ready();
  assert.deepEqual((await reports).map(messages), [["server: a"], ["server: b"], ["server: c"]]);
  await pause(HEAD_START_MS * 2);
  assert.equal(runs.length, 0);
});

test("the server stops a single run that it overtakes", async (t) => {
  const { check, runs, ready } = await slowServer(t);
  const report = check("a");
  await pause(HEAD_START_MS * 2);
  ready();
  assert.deepEqual(messages(await report), ["server: a"]);
  assert.equal(runs.length, 1);
  assert.ok(runs[0].signal.aborted);
});

test("many files at once start one Java at a time", async (t) => {
  const { check, runs, ready } = await slowServer(t);
  const texts = ["a", "b", "c", "d"];
  const reports = Promise.all(texts.map((text) => check(text)));
  await pause(HEAD_START_MS * 2);
  assert.equal(runs.length, 1);
  runs[0].finish();
  await pause(20);
  assert.equal(runs.length, 2);
  ready();
  // Any of them may go first.
  const expected = texts.map((text) => [`${text === runs[0].text ? "single" : "server"}: ${text}`]);
  assert.deepEqual((await reports).map(messages), expected);
  await pause(20);
  assert.equal(runs.length, 2, "the ones that were waiting must not start any more");
});

test("a changed or closed file stops its check, and the next one gets its turn", async (t) => {
  const { check, runs, ready, checked } = await slowServer(t);
  const [old, waiting] = [new AbortController(), new AbortController()];
  const results = [check("old", old.signal), check("closed", waiting.signal)];
  await pause(HEAD_START_MS * 2);
  const newer = check("new");
  old.abort();
  waiting.abort();
  // Right away, not once the server is ready.
  for (const result of results) {
    await assert.rejects(result);
  }
  await pause(20);
  assert.ok(runs[0].signal.aborted);
  assert.equal(runs.length, 2);
  assert.equal(runs[1].text, "new");
  runs[1].finish();
  assert.deepEqual(messages(await newer), ["single: new"]);
  ready();
  await pause(50);
  assert.deepEqual(checked, []);
});

test("closing the window ends both, without counting as a failure", async (t) => {
  const { engine, check, runs, windows, failures } = await slowServer(t);
  const run = new AbortController();
  const result = check("a", run.signal);
  await pause(HEAD_START_MS * 2);
  // What Validator.dispose() does.
  run.abort();
  engine.reset();
  await assert.rejects(result);
  await pause(50);
  assert.ok(runs[0].signal.aborted);
  assert.equal(windows.size, 0, "the host must see that the window is gone");
  assert.deepEqual(failures, []);
});

test("letting go of the server after a single run won is not a failure either", async (t) => {
  const { engine, check, runs, failures } = await slowServer(t);
  const result = check("a");
  await pause(HEAD_START_MS * 2);
  runs[0].finish();
  await result;
  engine.reset();
  await pause(50);
  assert.deepEqual(failures, []);
});

test("a single run that fails leaves it to the server", async (t) => {
  const { check, runs, ready, failures } = await slowServer(t);
  const report = check("a");
  await pause(HEAD_START_MS * 2);
  runs[0].fail();
  await pause(20);
  ready();
  assert.deepEqual(messages(await report), ["server: a"]);
  assert.deepEqual(failures, []);
});

test("a server that fails leaves it to the single run that is busy", async (t) => {
  const { check, runs, fail, failures } = await slowServer(t);
  const report = check("a");
  await pause(HEAD_START_MS * 2);
  fail();
  await pause(50);
  assert.equal(runs.length, 1, "it must not start another one");
  runs[0].finish();
  assert.deepEqual(messages(await report), ["single: a"]);
  assert.deepEqual(failures, ["too slow"]);
});

test("a server that fails after a single run won is still reported", async (t) => {
  const { check, runs, fail, failures } = await slowServer(t);
  const report = check("a");
  await pause(HEAD_START_MS * 2);
  runs[0].finish();
  await report;
  fail();
  await pause(50);
  assert.deepEqual(failures, ["too slow"]);
});

test("files that wait for their turn still get checked when the server fails", async (t) => {
  const { check, runs, fail } = await slowServer(t);
  const reports = ["a", "b", "c"].map((text) => check(text));
  await pause(HEAD_START_MS * 2);
  fail();
  for (let i = 0; i < 3; i++) {
    await pause(50);
    assert.equal(runs.length, i + 1);
    runs[i].finish();
  }
  assert.deepEqual((await Promise.all(reports)).map(messages), [["single: a"], ["single: b"], ["single: c"]]);
});
