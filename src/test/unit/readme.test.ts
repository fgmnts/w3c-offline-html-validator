import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { runOnce } from "../../cli";
import { applyFilters } from "../../filter";
import { resolveRuntime } from "../../runtime";
import { parseReport } from "../../vnu";

const root = path.join(__dirname, "..", "..", "..");

// Fails when a new checker words a message differently, so the example does not silently stop working.
test("the README example for the rules of 0.1.2 matches what the checker says", async () => {
  const readme = fs.readFileSync(path.join(root, "README.md"), "utf8");
  const example = /Keep the Rules of 0\.1\.2\*\*[^]*?```jsonc\r?\n([^]*?)```/.exec(readme)![1];
  const settings = JSON.parse(`{${example.replace(/^\s*\/\/.*$/gm, "")}}`);
  const ignore: string[] = settings["OfflineW3cHTMLValidator.ignore"];
  const severityOverrides: Record<string, string> = settings["OfflineW3cHTMLValidator.severityOverrides"];

  const text = `<!DOCTYPE html>
<html>
<head><title>x</title></head>
<body>
<h2>x</h2><h4>x</h4><br/>
<p id="x" aria-label="x">x</p><p aria-labelledby="x">x</p>
<table width="1"><tr><td role="cell">x</td></tr></table>
<table role="table"><tr role="row"><td>x</td></tr></table>
<details><summary role="button">x</summary>x</details>
<form action=""><input type="hidden" name="x" autocomplete="off"><input type="hidden" name="y" aria-label="x"></form>
</body>
</html>
`;
  const output = await runOnce(resolveRuntime(root, ""), {
    text, contentType: "text/html", noStream: true, noLangDetect: true, signal: new AbortController().signal,
  });
  const { issues } = parseReport(output, text);
  const apply = (ignored: string[], overrides = {}) =>
    applyFilters(issues, text, { ignore: ignored, ignorePresets: [], severityOverrides: overrides, minimumSeverity: "hint" });

  for (const pattern of ignore) {
    assert.ok(apply([pattern]).ignored > 0, `nothing matches ${pattern}`);
  }
  for (const pattern of Object.keys(severityOverrides)) {
    assert.ok(apply([pattern]).ignored > 0, `nothing matches ${pattern}`);
  }
  const result = apply(ignore, severityOverrides);
  assert.deepEqual(result.invalidPatterns, []);
  // The checker of 0.1.2 reported the same number of each for this page.
  const count = (severity: string) => result.issues.filter((issue) => issue.severity === severity).length;
  assert.deepEqual([count("error"), count("warning"), result.issues.length], [2, 6, 8]);
});
