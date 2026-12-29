import { spawn } from "child_process";
import * as http from "http";
import * as net from "net";
import * as os from "os";
import * as path from "path";
import { assertSafeServer } from "./bundledChecker";
import { CheckRequest } from "./cli";
import { Runtime } from "./runtime";
import { HostMessage, HostOptions, USER_AGENT, hostAddress } from "./serverProtocol";

/** A window lets go of the server when it has not validated anything for this long. */
const IDLE_MS = 10 * 60_000;
/** Long enough to close one window and open another without a restart. */
const LINGER_MS = 30_000;
const START_TIMEOUT_MS = 40_000;
const CHECK_TIMEOUT_MS = 30_000;
/** A computer that is not very slow or busy has the server ready within this time. */
const HEAD_START_MS = 3000;
/** A server that takes longer than this is reported as starting. One that runs already answers much sooner. */
const STARTING_DELAY_MS = 200;

/** Makes Java load what most checks need. */
const WARM_UP = `<!DOCTYPE html><html lang="en"><head><title>x</title><style>a { color: red }</style></head>
<body><h1>x</h1><p foo="1"><a href="x">x</a></p><img src="x"><table><tr><td>x</table><svg><path d="M0 0"/></svg></body></html>`;

interface Connection {
  address: string;
  openedAt: number;
  ready: boolean;
  /** Whether it was reported as starting. */
  starting: boolean;
  port: Promise<number>;
  close: () => void;
}

/** This window let go of the server while it was still starting. */
export class Disconnected extends Error {}

/** This window's connection to the server that all windows share. */
export class SharedServer {
  private connection: Connection | undefined;
  private idle: NodeJS.Timeout | undefined;

  constructor(
    private readonly idleMs = IDLE_MS,
    private readonly lingerMs = LINGER_MS,
    private readonly preferredPort: () => number = () => 0,
    private readonly onReady: (port: number) => void = () => undefined,
    private readonly headStartMs = HEAD_START_MS,
    private readonly onStartingChange: () => void = () => undefined
  ) {}

  /** Whether checks can go to the server without waiting for it to start. */
  get isReady(): boolean {
    return this.connection?.ready ?? false;
  }

  /** Since when the server has been starting, or undefined when it is not, or only just. */
  get startingSince(): number | undefined {
    return this.connection?.starting ? this.connection.openedAt : undefined;
  }

  /** Starts the server ahead of the next check. When it runs already, this only keeps it running. */
  async warmUp(runtime: () => Runtime, signal: AbortSignal): Promise<void> {
    if (this.connection) {
      this.restartIdle();
    } else {
      await this.check(runtime(), { text: WARM_UP, contentType: "text/html", noStream: true, noLangDetect: true, signal });
    }
  }

  /** Resolves with the checker's JSON output. Calls `onSlowStart` when the server takes long to get ready. */
  async check(runtime: Runtime, request: CheckRequest, onSlowStart: () => void = () => undefined): Promise<string> {
    clearTimeout(this.idle);
    try {
      const port = await this.untilReady(runtime, onSlowStart);
      try {
        return await post(port, request);
      } catch (error) {
        if (request.signal.aborted || error instanceof CheckTimeout) {
          throw error;
        }
        // The server may have stopped since the last check; a second failure is real.
        this.disconnect();
        return await post(await this.untilReady(runtime, onSlowStart), request);
      }
    } finally {
      this.restartIdle();
    }
  }

  private async untilReady(runtime: Runtime, onSlowStart: () => void): Promise<number> {
    const { port, openedAt } = this.connect(runtime);
    // Never fires for a server that is ready, because then the port is there first.
    const slow = setTimeout(onSlowStart, Math.max(0, openedAt + this.headStartMs - Date.now()));
    try {
      return await port;
    } finally {
      clearTimeout(slow);
    }
  }

  private restartIdle(): void {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => this.disconnect(), this.idleMs);
    this.idle.unref();
  }

  /** Lets go of the server; the next check connects again. */
  disconnect(): void {
    clearTimeout(this.idle);
    this.connection?.close();
    this.forget();
  }

  private forget(): void {
    const wasStarting = this.connection?.starting;
    this.connection = undefined;
    if (wasStarting) {
      this.onStartingChange();
    }
  }

  private connect(runtime: Runtime): Connection {
    const preferred = this.preferredPort();
    const address = hostAddress(runtime, preferred);
    if (this.connection?.address !== address) {
      this.disconnect();
      assertSafeServer(runtime.jar);
      const options = { address, java: runtime.java, jar: runtime.jar, port: preferred, lingerMs: this.lingerMs };
      const onLost = () => {
        if (this.connection === connection) {
          this.forget();
        }
      };
      const onWait = () => {
        if (this.connection === connection && !connection.ready) {
          connection.starting = true;
          this.onStartingChange();
        }
      };
      const connection = openConnection(options, onLost, onWait);
      this.connection = connection;
      connection.port.then(
        (port) => {
          connection.ready = true;
          this.onReady(port);
          if (connection.starting) {
            connection.starting = false;
            this.onStartingChange();
          }
        },
        () => undefined
      );
    }
    return this.connection!;
  }
}

class CheckTimeout extends Error {}

/**
 * Connects to the host, starting one when there is none. `onLost` runs when the
 * connection ends, `onWait` when the server turns out not to be ready yet.
 */
function openConnection(options: HostOptions, onLost: () => void, onWait: () => void): Connection {
  let socket: net.Socket | undefined;
  let closed = false;
  const deadline = Date.now() + START_TIMEOUT_MS;
  let waiting: NodeJS.Timeout | undefined;
  // Counts from the first sign of a host, or of none. An answer that came in while
  // this window was busy is read before setImmediate runs.
  const startWaiting = () => (waiting ??= setTimeout(() => setImmediate(onWait), STARTING_DELAY_MS));

  const port = new Promise<number>((resolve, reject) => {
    let nextStart = 0;
    const fail = (reason: string) => failWith(new Error(reason));
    const failWith = (error: Error) => {
      closed = true;
      socket?.destroy();
      onLost();
      reject(error);
    };
    const attempt = () => {
      if (closed) {
        return failWith(new Disconnected("The connection was closed"));
      }
      let received = "";
      let answered = false;
      socket = net.connect(options.address);
      socket.on("connect", startWaiting);
      socket.on("data", (chunk) => {
        received += chunk;
        if (answered || !received.includes("\n")) {
          return;
        }
        answered = true;
        const message: HostMessage = JSON.parse(received);
        if ("port" in message) {
          resolve(message.port);
        } else {
          fail(message.error);
        }
      });
      socket.on("error", (error: NodeJS.ErrnoException) => {
        // Nobody is listening. Start a host, and again if that one went away.
        if (!answered && !closed && ["ENOENT", "ECONNREFUSED"].includes(error.code ?? "") && Date.now() > nextStart) {
          nextStart = Date.now() + 5000;
          startHost(options);
          startWaiting();
        }
      });
      socket.on("close", () => {
        if (answered) {
          onLost();
        } else if (closed) {
          failWith(new Disconnected("The connection was closed"));
        } else if (Date.now() > deadline) {
          fail("Could not reach the validator server");
        } else {
          setTimeout(attempt, 50);
        }
      });
    };
    attempt();
  });
  // Whoever awaits the port handles the failure.
  port.catch(() => undefined);
  return {
    address: options.address,
    openedAt: Date.now(),
    ready: false,
    starting: false,
    port,
    close: () => {
      closed = true;
      socket?.destroy();
    },
  };
}

function startHost(options: HostOptions): void {
  const env: NodeJS.ProcessEnv = { ...process.env, ELECTRON_RUN_AS_NODE: "1" };
  delete env.NODE_OPTIONS;
  const child = spawn(process.execPath, [path.join(__dirname, "serverHost.js"), JSON.stringify(options)], {
    // It outlives this window, and must not keep the window's folder in use.
    detached: true,
    cwd: os.homedir(),
    env,
    stdio: "ignore",
    windowsHide: true,
  });
  child.on("error", () => undefined);
  child.unref();
}

function post(port: number, { text, contentType, signal }: CheckRequest): Promise<string> {
  return new Promise((resolve, reject) => {
    const timeout = AbortSignal.timeout(CHECK_TIMEOUT_MS);
    const body = Buffer.from(text, "utf8");
    const request = http.request(
      {
        host: "127.0.0.1",
        port,
        method: "POST",
        path: "/?out=json",
        headers: {
          "Content-Type": `${contentType}; charset=utf-8`,
          "Content-Length": body.length,
          "User-Agent": USER_AGENT,
        },
        signal: AbortSignal.any([signal, timeout]),
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("error", reject);
        response.on("end", () => {
          const output = Buffer.concat(chunks).toString("utf8");
          if (response.statusCode === 200) {
            resolve(output);
          } else {
            reject(new Error(`The validator server answered ${response.statusCode}: ${output.slice(0, 200)}`));
          }
        });
      }
    );
    request.on("error", (error) =>
      reject(timeout.aborted ? new CheckTimeout(`Validation timed out after ${CHECK_TIMEOUT_MS / 1000} seconds`) : error)
    );
    request.end(body);
  });
}
