import * as assert from "node:assert/strict";
import { test } from "node:test";
import { contentTypeOf } from "../../contentType";

const off = { languages: [] as string[], checkCss: false, checkSvg: false };
const on = { languages: ["php"], checkCss: true, checkSvg: true };
const type = (languageId: string, fileName: string, settings = off) => contentTypeOf({ languageId, fileName }, settings);

test("HTML and XHTML are always checked", () => {
  assert.equal(type("html", "/a/index.html"), "text/html");
  assert.equal(type("html", "Untitled-1"), "text/html");
  assert.equal(type("html", "/a/index.XHTML"), "application/xhtml+xml");
});

test("other types only when asked", () => {
  for (const [languageId, fileName] of [["css", "a.css"], ["xml", "a.svg"], ["svg", "a.svg"], ["php", "a.php"]]) {
    assert.equal(type(languageId, fileName), undefined);
  }
  assert.equal(type("css", "a.css", on), "text/css");
  assert.equal(type("xml", "a.svg", on), "image/svg+xml");
  assert.equal(type("php", "a.php", on), "text/html");
  assert.equal(type("xml", "a.xml", on), undefined);
  assert.equal(type("scss", "a.scss", on), undefined);
});
