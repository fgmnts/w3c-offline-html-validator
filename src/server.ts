import { spawn } from "child_process";
import * as http from "http";
import * as net from "net";
import * as os from "os";
import * as path from "path";
import { CheckRequest } from "./cli";
import { Runtime } from "./runtime";
import { HostMessage, HostOptions, USER_AGENT, hostAddress } from "./serverProtocol";
import { assertSafeServer } from "./updater";

/** A window lets go of the server when it has not validated anything for this long. */
const IDLE_MS = 10 * 60_000;
/** Long enough to close one window and open another without a restart. */
const LINGER_MS = 30_000;
const START_TIMEOUT_MS = 40_000;
const CHECK_TIMEOUT_MS = 30_000;

/** Makes Java load what most checks need. */
const WARM_UP = `<!DOCTYPE html><html lang="en"><head><title>x</title><style>a { color: red }</style></head>
<body><h1>x</h1><p foo="1"><a href="x">x</a></p><img src="x"><table><tr><td>x</table><svg><path d="M0 0"/></svg></body></html>`;

interface Connection {
  address: string;
  port: Promise<number>;
  close: () => void;
}

/** This window's connection to the server that all windows share. */
export class SharedServer {
  private connection: Connection | undefined;
  private idle: NodeJS.Timeout | undefined;

  constructor(
    private readonly idleMs = IDLE_MS,
    private readonly lingerMs = LINGER_MS,
    private readonly preferredPort: () => number = () => 0,
    private readonly onReady: (port: number) => void = () => undefined
  ) {}

  /** Starts the server ahead of the next check. When it runs already, this only keeps it running. */
  async warmUp(runtime: () => Runtime, signal: AbortSignal): Promise<void> {
    if (this.connection) {
      this.restartIdle();
    } else {
      await this.check(runtime(), { text: WARM_UP, contentType: "text/html", noStream: true, noLangDetect: true, signal });
    }
  }

  /** Resolves with the checker's JSON output. */
  async check(runtime: Runtime, request: CheckRequest): Promise<string> {
    clearTimeout(this.idle);
    try {
      const port = await this.connect(runtime);
      try {
        return await post(port, request);
      } catch (error) {
        if (request.signal.aborted || error instanceof CheckTimeout) {
          throw error;
        }
        // The server may have stopped since the last check; a second failure is real.
        this.disconnect();
        return await post(await this.connect(runtime), request);
      }
    } finally {
      this.restartIdle();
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
    this.connection = undefined;
  }

  private connect(runtime: Runtime): Promise<number> {
    const preferred = this.preferredPort();
    const address = hostAddress(runtime, preferred);
    if (this.connection?.address !== address) {
      this.disconnect();
      assertSafeServer(runtime.jar);
      const options = { address, java: runtime.java, jar: runtime.jar, port: preferred, lingerMs: this.lingerMs };
      const connection = openConnection(options, () => {
        if (this.connection === connection) {
          this.connection = undefined;
        }
      });
      this.connection = connection;
      connection.port.then(this.onReady, () => undefined);
    }
    return this.connection!.port;
  }
}

class CheckTimeout extends Error {}

/** Connects to the host, starting one when there is none. `onLost` runs when the connection ends. */
function openConnection(options: HostOptions, onLost: () => void): Connection {
  let socket: net.Socket | undefined;
  let closed = false;
  const deadline = Date.now() + START_TIMEOUT_MS;

  const port = new Promise<number>((resolve, reject) => {
    let nextStart = 0;
    const fail = (reason: string) => {
      closed = true;
      socket?.destroy();
      onLost();
      reject(new Error(reason));
    };
    const attempt = () => {
      if (closed) {
        return fail("The connection was closed");
      }
      let received = "";
      let answered = false;
      socket = net.connect(options.address);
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
        }
      });
      socket.on("close", () => {
        if (answered) {
          onLost();
        } else if (closed) {
          fail("The connection was closed");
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
