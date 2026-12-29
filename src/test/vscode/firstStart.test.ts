import * as vscode from "vscode";
import { fixture, messagesFor, until } from "./helpers";

const LIMIT_SECONDS = 120;

// Outside a suite, so it runs once, before all tests in all files. The first start
// of the checker takes half a minute on a slow Intel Mac of GitHub, which is as
// long as a test waits. The tests themselves keep that shorter limit.
suiteSetup(async function () {
  this.timeout((LIMIT_SECONDS + 10) * 1000);
  const start = Date.now();
  const uri = fixture("errors.html");
  await vscode.window.showTextDocument(uri);
  await until("the first result of the checker", () => messagesFor(uri).length > 0, LIMIT_SECONDS);
  console.log(`The first result took ${((Date.now() - start) / 1000).toFixed(1)} seconds`);
});
