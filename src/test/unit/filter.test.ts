import * as assert from "node:assert/strict";
import { test } from "node:test";
import { FilterSettings, applyFilters, patternFor, similarPatternFor } from "../../filter";
import { Issue } from "../../vnu";

const HEADING = "Section lacks heading. Consider using “h2”-“h6” elements to add identifying headings to all sections.";
const SLASH = "Trailing slash on void elements has no effect and interacts badly with unquoted attribute values.";
const CLICK = "Attribute “@click.prevent” not allowed on element “div” at this point.";
const FOO = "Attribute “foo” not allowed on element “div” at this point.";

const defaults: FilterSettings = { ignore: [], ignorePresets: [], severityOverrides: {}, minimumSeverity: "hint" };
const issue = (message: string, startLine = 0, severity: Issue["severity"] = "warning"): Issue => ({
  message, severity, startLine, startColumn: 0, endLine: startLine, endColumn: 1,
});
const kept = (messages: string[], settings: Partial<FilterSettings>, filterFile?: string) =>
  applyFilters(messages.map((message) => issue(message)), "", { ...defaults, ...settings }, filterFile).issues.map((i) => i.message);

test("ignores by text, whatever the case and quotes", () => {
  assert.deepEqual(kept([HEADING, SLASH], { ignore: ["section lacks heading"] }), [SLASH]);
  assert.deepEqual(kept([FOO, CLICK], { ignore: ['Attribute "foo" not'] }), [CLICK]);
  assert.deepEqual(kept([HEADING], { ignore: ["", "  "] }), [HEADING]);
});

test("ignores by regular expression, and reports a broken one", () => {
  assert.deepEqual(kept([FOO, CLICK], { ignore: ["/^Attribute “@/"] }), [FOO]);
  const result = applyFilters([issue(FOO)], "", { ...defaults, ignore: ["/(/", "foo"] });
  assert.deepEqual(result, { issues: [], ignored: 1, invalidPatterns: ["/(/"] });
});

test("presets cover framework attributes but not ordinary ones", () => {
  const attributes = ["@click", ":class", "#slot", "[prop]", "(click)", "*ngif", "x-data", "v-if", "hx-get", "ng-if", "wire:model"];
  const messages = attributes.map((name) => `Attribute “${name}” not allowed on element “div” at this point.`);
  assert.deepEqual(kept([...messages, FOO], { ignorePresets: ["frameworkAttributes", "unknown"] }), [FOO]);
});

test("the filter file works like the checker's own: whole message, # for comments", () => {
  assert.deepEqual(kept([HEADING, SLASH], {}, "# headings\r\nSection lacks heading.*\r\n\r\nTrailing slash\r\n"), [SLASH]);
});

test("overrides severity, hides with off, and applies the minimum afterwards", () => {
  const settings: FilterSettings = {
    ...defaults,
    severityOverrides: { "Trailing slash": "hint", "Section lacks": "error", foo: "off" },
    minimumSeverity: "warning",
  };
  const { issues, ignored } = applyFilters([issue(HEADING), issue(SLASH), issue(FOO), issue(CLICK)], "", settings);
  assert.deepEqual(issues.map((i) => i.severity), ["error", "warning"]);
  assert.equal(ignored, 2);
});

test("comments ignore the next line, or everything in between", () => {
  const text = [
    "<!-- w3c-ignore-next-line -->", // 0
    "<a>", // 1
    "<b>", // 2
    "<!-- w3c-ignore-next-line Section lacks heading -->", // 3
    "<c>", // 4
    "<!-- w3c-disable --><d>", // 5
    "<e>", // 6
    "<!-- w3c-enable -->", // 7
    "<f>", // 8
    "/* w3c-disable foo */", // 9
    "<g>", // 10
  ].join("\r\n");
  const lines = (message: string) =>
    applyFilters([1, 2, 4, 5, 6, 8, 10].map((line) => issue(message, line)), text, defaults).issues.map((i) => i.startLine);
  assert.deepEqual(lines(SLASH), [2, 4, 8, 10]);
  assert.deepEqual(lines(HEADING), [2, 8, 10]);
  assert.deepEqual(lines(FOO), [2, 4, 8]);
});

test("the patterns the quick fixes write match what they were made from", () => {
  assert.equal(patternFor(HEADING), "Section lacks heading.");
  assert.equal(patternFor(CLICK), CLICK);
  assert.equal(similarPatternFor(HEADING), undefined);
  assert.deepEqual(kept([CLICK, FOO, SLASH], { ignore: [similarPatternFor(CLICK)!] }), [SLASH]);
  for (const message of [HEADING, SLASH, CLICK, "CSS: “a/b (c)”: Parse Error."]) {
    assert.deepEqual(kept([message], { ignore: [patternFor(message)] }), []);
  }
});
