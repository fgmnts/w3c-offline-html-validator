import * as assert from "node:assert/strict";
import * as path from "node:path";
import { test } from "node:test";
import { runOnce } from "../../cli";
import { resolveRuntime } from "../../runtime";
import { parseReport } from "../../vnu";

// These run the real validator, so `npm run build:validator` comes first.
const root = path.join(__dirname, "..", "..", "..");
const runtime = resolveRuntime(root, "");
const page = (body: string) => `<!DOCTYPE html>\n<html lang="en">\n<head><title>é “x”</title></head>\n<body>\n${body}\n</body>\n</html>\n`;
const options = { contentType: "text/html", noStream: true, noLangDetect: true } as const;
const signal = () => new AbortController().signal;

test("validates text, not a file", async () => {
  const text = page('<img src="a.png">');
  const { issues } = parseReport(await runOnce(runtime, { ...options, text, signal: signal() }), text);
  assert.equal(issues.length, 1);
  assert.match(issues[0].message, /“alt”/);
  assert.deepEqual([issues[0].startLine, issues[0].startColumn, issues[0].endColumn], [4, 0, 17]);
});

test("noStream keeps going where the streaming parser gives up", async () => {
  const text = page('<table>stray<tr><td>a</td></tr></table><img src="a.png">');
  const [streaming, buffered] = await Promise.all(
    [false, true].map(async (noStream) =>
      parseReport(await runOnce(runtime, { ...options, noStream, text, signal: signal() }), text)
    )
  );
  assert.equal(streaming.incomplete, true);
  assert.equal(buffered.incomplete, false);
  assert.ok(buffered.issues.some((issue) => issue.message.includes("“alt”")));
});

test("can be cancelled", async () => {
  const run = new AbortController();
  const result = runOnce(runtime, { ...options, text: page(""), signal: run.signal });
  run.abort();
  await assert.rejects(result, { name: "AbortError" });
});

test("explains a missing Java", async () => {
  const missing = { ...runtime, java: "/does/not/exist/java", bundled: false };
  await assert.rejects(runOnce(missing, { ...options, text: "", signal: signal() }), /Install Java 17 or newer/);
});
