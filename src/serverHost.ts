// Runs as a separate, detached process that all windows share. It starts the
// checker's web server, tells every window that connects which port it is on,
// and stops it once no window is connected any more. A window that closes or
// crashes loses its connection, so nothing is left running.
import { ChildProcess, spawn } from "child_process";
import * as fs from "fs";
import * as http from "http";
import * as net from "net";
import { CHECKER_JAVA_ARGS } from "./runtime";
import { HostMessage, HostOptions, USER_AGENT } from "./serverProtocol";

const FAILURE_LINGER_MS = 2000;
/** Long, because no check waits for this: a slow or busy computer runs them separately in the meantime. */
const START_TIMEOUT_MS = 3 * 60_000;

const options: HostOptions = JSON.parse(process.argv[2]);
const windows = new Set<net.Socket>();
let java: ChildProcess | undefined;
let message: HostMessage | undefined;
let linger: NodeJS.Timeout | undefined;

const host = net.createServer((socket) => {
  windows.add(socket);
  clearTimeout(linger);
  socket.on("error", () => undefined);
  socket.on("close", () => {
    windows.delete(socket);
    stopWhenUnused();
  });
  socket.resume();
  if (message) {
    socket.write(`${JSON.stringify(message)}\n`);
  }
});

function stopWhenUnused(): void {
  clearTimeout(linger);
  if (!windows.size) {
    linger = setTimeout(stop, options.lingerMs);
  }
}

function stop(): void {
  // First stop being found, so a window that comes now starts a new host.
  host.close();
  java?.kill();
  process.exit(0);
}

function announce(result: HostMessage): void {
  message = result;
  windows.forEach((socket) => socket.write(`${JSON.stringify(result)}\n`));
}

function fail(error: string): void {
  if (message) {
    // It did run. The windows notice that we are gone and start a new host.
    stop();
  }
  // Stay a moment, so windows that are still connecting hear the reason too.
  announce({ error });
  setTimeout(stop, FAILURE_LINGER_MS);
}

function listen(retry: boolean): void {
  host.once("error", (error: NodeJS.ErrnoException) => {
    if (error.code !== "EADDRINUSE") {
      process.exit(1);
    }
    // Either another host is running, or one crashed and left its socket file.
    const probe = net.connect(options.address);
    probe.on("connect", () => process.exit(0));
    probe.on("error", () => {
      if (!retry) {
        process.exit(1);
      }
      fs.rmSync(options.address, { force: true });
      listen(false);
    });
  });
  host.listen(options.address, () => {
    stopWhenUnused();
    void startJava();
  });
}

async function startJava(): Promise<void> {
  const port = await freePort(options.port).catch((error: Error) => fail(error.message));
  if (!port) {
    return;
  }
  let stderr = "";
  java = spawn(
    options.java,
    [
      "-Xmx512m",
      "-XX:+UseSerialGC",
      ...CHECKER_JAVA_ARGS,
      "-Dnu.validator.servlet.max-file-size=33554432",
      // Only check what is posted, never fetch a URL.
      "-Dnu.validator.servlet.allowed-address-type=none",
      "-cp", options.jar,
      "nu.validator.servlet.Main", String(port),
    ],
    // The environment variable wins from the system property, so set this one.
    { env: { ...process.env, BIND_ADDRESS: "127.0.0.1" }, stdio: ["ignore", "ignore", "pipe"], windowsHide: true }
  );
  java.stderr?.on("data", (chunk: Buffer) => (stderr = (stderr + chunk).slice(-2000)));
  java.on("error", (error) => fail(error.message));
  java.on("exit", (code) => fail(`Java stopped with code ${code}: ${stderr.trim()}`));

  const deadline = Date.now() + START_TIMEOUT_MS;
  while (!message) {
    if (await answers(port)) {
      announce({ port });
    } else if (Date.now() > deadline) {
      fail("The server did not start in time");
    } else {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
}

/** The preferred port, or any other when that is taken or not allowed. */
function freePort(preferred: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.on("error", (error) => (preferred ? resolve(freePort(0)) : reject(error)));
    probe.listen(preferred, "127.0.0.1", () => {
      const { port } = probe.address() as net.AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

function answers(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    http
      .get({ host: "127.0.0.1", port, agent: false, headers: { "User-Agent": USER_AGENT } }, (response) => {
        response.resume();
        resolve(response.statusCode === 200);
      })
      .on("error", () => resolve(false));
  });
}

for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) {
  process.on(signal, stop);
}
listen(true);
