import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { WatchglassPairing } from "./pairing.mjs";

const host = "127.0.0.1";
const port = 41792;
const maxRequestLength = 2048;
const maxProviderRecord = 365000;
const interval = 140;
const disconnectMs = 1800;
const origin = process.argv[2];
if (process.platform !== "win32") throw new Error("This companion requires Windows.");
const pairing = new WatchglassPairing(origin);
const workerFile = fileURLToPath(new URL("./windows-window-provider.ps1", import.meta.url));

class WindowProvider {
  child = null;
  waiting = null;
  startup = null;
  partial = "";

  start() {
    if (this.child) return this.startup;
    const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-File", workerFile], {
      windowsHide: true,
      stdio: ["pipe", "pipe", "ignore"],
    });
    this.child = child;
    const started = this.readResponse(12000);
    this.startup = started.then((response) => {
      if (response.ready !== true) throw new Error("PROVIDER_UNAVAILABLE");
    });
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (data) => {
      if (this.child !== child) return;
      this.partial += data;
      if (this.partial.length > maxProviderRecord) return this.stop();
      const newline = this.partial.indexOf("\n");
      if (newline < 0) return;
      const raw = this.partial.slice(0, newline);
      this.partial = this.partial.slice(newline + 1);
      if (this.partial || !this.waiting) return this.stop();
      try {
        this.waiting.finish(JSON.parse(raw));
      } catch {
        this.stop();
      }
    });
    const failed = () => {
      if (this.child === child) this.stop();
    };
    child.on("exit", failed);
    child.on("error", failed);
    child.stdin.on("error", failed);
    return this.startup;
  }

  readResponse(ms) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.stop(), ms);
      const finish = (value) => {
        clearTimeout(timer);
        this.waiting = null;
        if (value) resolve(value);
        else reject(new Error("PROVIDER_UNAVAILABLE"));
      };
      this.waiting = { finish };
    });
  }

  async run(command) {
    await this.start();
    if (this.waiting || !this.child) throw new Error("PROVIDER_UNAVAILABLE");
    const result = this.readResponse(950);
    this.child.stdin.write(JSON.stringify(command) + "\n");
    return result;
  }

  stop() {
    const child = this.child;
    this.child = null;
    this.startup = null;
    this.partial = "";
    this.waiting?.finish(null);
    if (child) {
      child.stdin.destroy();
      child.kill();
    }
  }
}

const provider = new WindowProvider();
let catalog = new Map();
let selected = null;
let previousPoll = 0;
let freezeTimer;
let pending = false;
let requestWindow = Date.now();
let requests = 0;

function stop() {
  clearTimeout(freezeTimer);
  if (selected) console.error("Watchglass window capture stopped.");
  selected = null;
  catalog.clear();
  provider.stop();
}

function lease() {
  clearTimeout(freezeTimer);
  freezeTimer = setTimeout(stop, selected?.active ? disconnectMs : 45000);
  freezeTimer.unref();
}

async function frame(window) {
  const result = await provider.run({
    action: "frame",
    handle: window.handle,
    process: window.process,
    started: window.started,
  });
  if (result.error || !Array.isArray(result.geometry) || typeof result.jpeg !== "string") {
    stop();
    return { status: 409, body: { error: "WINDOW_UNAVAILABLE" } };
  }
  if (window.geometry && !result.geometry.every((dimension, i) => dimension === window.geometry[i])) {
    stop();
    return { status: 409, body: { error: "WINDOW_CHANGED" } };
  }
  window.geometry = result.geometry;
  lease();
  return { status: 200, body: { geometry: result.geometry, jpeg: result.jpeg, sequence: ++window.sequence } };
}

async function run(command) {
  const ok = (body) => ({ status: 200, body });
  const conflict = () => ({ status: 409, body: { error: "SELECT_WINDOW_AGAIN" } });
  switch (command.command) {
    case "pair":
      return ok({ paired: true, provider: "windows-window-v1" });
    case "list": {
      stop();
      const result = await provider.run({ action: "list" });
      if (!Array.isArray(result.sources)) throw new Error("Provider unavailable");
      catalog = new Map(result.sources.map((entry) => [randomBytes(16).toString("base64url"), entry]));
      lease();
      return ok({ windows: [...catalog].map(([id, { name }]) => ({ id, name })) });
    }
    case "preview": {
      const window = catalog.get(command.source);
      if (!window || selected) return conflict();
      selected = { window, id: command.source, active: false };
      window.sequence = 0;
      console.error("Watchglass window preview is active. Press Ctrl+C to stop.");
      return frame(window);
    }
    case "start": {
      if (!selected || selected.id !== command.source || selected.active) return conflict();
      selected.active = true;
      lease();
      return ok({ active: true });
    }
    case "frame": {
      if (!selected?.active) return conflict();
      if (Date.now() - previousPoll < interval) return { status: 429, body: { error: "FRAME_RATE_LIMIT" } };
      previousPoll = Date.now();
      return frame(selected.window);
    }
    case "stop":
    case "revoke":
      stop();
      return ok({ stopped: true });
    default:
      return { status: 400, body: { error: "INVALID_COMMAND" } };
  }
}

async function requestBody(request) {
  const parts = [];
  let size = 0;
  for await (const part of request) {
    size += part.length;
    if (size > maxRequestLength) throw new Error("Invalid length");
    parts.push(part);
  }
  return JSON.parse(Buffer.concat(parts).toString("utf8"));
}

const server = createServer(
  { maxHeaderSize: 4096, requestTimeout: 4000, headersTimeout: 3000 },
  async (request, response) => {
    const respond = (status, body, sign = false) => {
      const encoded = body === undefined ? undefined : JSON.stringify(body);
      const headers = {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      };
      const signature = encoded !== undefined && sign && pairing.signResponse(status, encoded);
      if (signature) headers["Watchglass-Proof"] = signature;
      if (encoded !== undefined) headers["Content-Length"] = Buffer.byteLength(encoded);
      response.writeHead(status, headers);
      response.end(encoded);
    };
    if (
      request.socket.remoteAddress !== host ||
      request.headers.host !== host + ":" + port ||
      request.headers.origin !== origin ||
      request.url !== "/v1/watchglass"
    )
      return respond(403);
    response.setHeader("Access-Control-Allow-Origin", origin);
    response.setHeader("Vary", "Origin");
    response.setHeader("Access-Control-Expose-Headers", "Watchglass-Proof");
    if (request.method === "OPTIONS") {
      if (request.headers["access-control-request-method"] !== "POST") return respond(403);
      response.setHeader("Access-Control-Allow-Methods", "POST");
      response.setHeader("Access-Control-Allow-Headers", "content-type");
      if (request.headers["access-control-request-private-network"] === "true")
        response.setHeader("Access-Control-Allow-Private-Network", "true");
      return respond(204);
    }
    if (request.method !== "POST" || request.headers["content-type"] !== "application/json") return respond(415);
    if (Date.now() - requestWindow >= 1000) {
      requestWindow = Date.now();
      requests = 0;
    }
    if (++requests > 16 || pending) return respond(429, { error: "BUSY" });
    try {
      pending = true;
      const command = await requestBody(request);
      if (!pairing.authorize(origin, command)) return respond(403, { error: "PAIRING_UNAVAILABLE" });
      const { status, body } = await run(command);
      respond(status, body, command.command !== "revoke");
    } catch {
      stop();
      respond(409, { error: "PROVIDER_UNAVAILABLE" });
    } finally {
      pending = false;
    }
  },
);
server.maxConnections = 12;
server.setTimeout(4000, (socket) => socket.destroy());
const shutdown = () => {
  pairing.revoke();
  stop();
  server.closeAllConnections();
  server.close();
};
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
process.once("exit", stop);
setTimeout(shutdown, 120000).unref();
server.listen(port, host, () => {
  console.error("Watchglass Companion is ready. Open Game window capture and enter this one-time code:");
  console.error(pairing.localCode());
});
