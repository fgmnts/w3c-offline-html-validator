import * as assert from "assert";
import * as http from "http";
import * as net from "net";
import * as vscode from "vscode";
import { Api } from "../../extension";
import { USER_AGENT } from "../../serverProtocol";
import { fixture, until, withSetting } from "./helpers";

const STARTING = "W3C $(loading~spin) starting…";
const RESULT = "W3C: 1 error, 1 warning";
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const statusBarText = () =>
  vscode.extensions.getExtension<Api>("fgmnts.w3c-offline-html-validator")!.exports.statusBarText();

/** Another port needs a server of its own, so the extension has to start one. */
async function withNewServer(run: (port: number) => Promise<unknown>): Promise<void> {
  const port = await new Promise<number>((resolve) => {
    const probe = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as net.AddressInfo;
      probe.close(() => resolve(port));
    });
  });
  const update = (to: number | undefined) =>
    vscode.workspace.getConfiguration("OfflineW3cHTMLValidator").update("serverPort", to, vscode.ConfigurationTarget.Global);
  await update(port);
  try {
    await run(port);
  } finally {
    await update(undefined);
  }
}

suite("Status bar while the server starts", () => {
  let seen: string[];
  let watch: NodeJS.Timeout;

  setup(async () => {
    await vscode.window.showTextDocument(fixture("errors.html"));
    await until("the result", () => statusBarText() === RESULT);
    seen = [];
    watch = setInterval(() => {
      if (seen.at(-1) !== statusBarText()) {
        seen.push(statusBarText());
      }
    }, 10);
  });
  teardown(() => clearInterval(watch));

  test("says so until there is a result, and not when the server runs already", async () => {
    await withNewServer(async (port) => {
      await until("the label", () => seen.includes(STARTING));
      await until("the result", () => statusBarText() === RESULT);
      // On a slow computer a separate check was first, so wait for the server itself.
      let ready = false;
      const ask = setInterval(() => {
        http
          .get({ host: "127.0.0.1", port, agent: false, headers: { "User-Agent": USER_AGENT } }, (response) => {
            response.resume();
            ready ||= response.statusCode === 200;
          })
          .on("error", () => undefined);
      }, 200);
      try {
        await until("the server", () => ready);
      } finally {
        clearInterval(ask);
      }
      await pause(1000);
      assert.strictEqual(statusBarText(), RESULT);

      seen = [];
      await vscode.commands.executeCommand("offlineW3C.toggleValidation");
      await vscode.commands.executeCommand("offlineW3C.toggleValidation");
      await until("the result", () => statusBarText() === RESULT);
      await pause(500);
      assert.ok(!seen.includes(STARTING), seen.join("\n"));
    });
  });

  test("not when validation is off", async () => {
    await vscode.commands.executeCommand("offlineW3C.toggleValidation");
    try {
      await withNewServer(() => pause(1000));
      assert.ok(!seen.includes(STARTING), seen.join("\n"));
      assert.strictEqual(statusBarText(), "W3C $(circle-slash)");
    } finally {
      await vscode.commands.executeCommand("offlineW3C.toggleValidation");
    }
  });

  test("not when each check starts Java", async () => {
    await withSetting("validationMode", "singleRun", async () => {
      await until("the spinner", () => seen.includes("W3C $(loading~spin)"));
      await until("the result", () => statusBarText() === RESULT);
      assert.ok(!seen.includes(STARTING), seen.join("\n"));
    });
  });
});
