import * as assert from "node:assert/strict";
import { test } from "node:test";
import { parseReport } from "../../vnu";

const report = (...messages: object[]) => JSON.stringify({ messages });
const range = (output: string, text: string) => {
  const { startLine, startColumn, endLine, endColumn } = parseReport(output, text).issues[0];
  return [startLine, startColumn, endLine, endColumn];
};

test("maps message types to severities", () => {
  const output = report(
    { type: "error", message: "a" },
    { type: "info", subType: "warning", message: "b" },
    { type: "info", message: "c" }
  );
  assert.deepEqual(parseReport(output, "x").issues.map((issue) => issue.severity), ["error", "warning", "information"]);
});

test("covers the whole element", () => {
  assert.deepEqual(range(report({ type: "error", lastLine: 2, firstColumn: 3, lastColumn: 7 }), "a\n  <br/>\n"), [1, 2, 1, 7]);
});

test("covers an element that spans lines", () => {
  assert.deepEqual(
    range(report({ type: "error", firstLine: 1, firstColumn: 1, lastLine: 2, lastColumn: 6 }), "<img\n src=a>"),
    [0, 0, 1, 6]
  );
});

test("starts at the tag when the checker's range begins at the end of the line above", () => {
  const output = report({ type: "info", firstLine: 1, firstColumn: 16, lastLine: 2, lastColumn: 6 });
  assert.deepEqual(range(output, "<!DOCTYPE html>\r\n<html>"), [1, 0, 1, 6]);
});

test("is never empty when there is only an end position", () => {
  assert.deepEqual(range(report({ type: "error", lastLine: 1, lastColumn: 4 }), "abcdef"), [0, 3, 0, 4]);
});

test("stays inside the document", () => {
  assert.deepEqual(range(report({ type: "error", lastLine: 99, lastColumn: 99 }), "ab\ncd"), [1, 1, 1, 2]);
  assert.deepEqual(range(report({ type: "error" }), ""), [0, 0, 0, 0]);
});

test("notices that the parser gave up", () => {
  assert.equal(parseReport(report({ type: "error", subType: "fatal", message: "x" }), "").incomplete, true);
  assert.equal(parseReport(report(), "").incomplete, false);
});

test("treats failures of the checker itself as errors", () => {
  assert.throws(() => parseReport("", ""), /Unexpected output/);
  assert.throws(() => parseReport("{}", ""), /no messages/);
  assert.throws(() => parseReport(report({ type: "non-document-error", subType: "io", message: "disk" }), ""), /disk/);
});
