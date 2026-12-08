import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const pairingLifetimeMs = 120_000;
export const companionCommands = ["pair", "list", "preview", "start", "frame", "stop", "revoke"];
const identifier = /^[A-Za-z0-9_-]{22}$/u;
const codePattern = /^[a-f0-9]{64}$/u;

export function pairingMessage({ origin, session, sequence, command, source }) {
  return JSON.stringify([1, origin, session, sequence, command, source ?? null]);
}

export class WatchglassPairing {
  #origin;
  #clock;
  #expiresAt;
  #secret;
  #session = null;
  #sequence = -1;
  #revoked = false;

  constructor(origin, now = () => performance.now()) {
    const url = new URL(origin);
    if (
      url.origin !== origin ||
      !(url.protocol === "https:" || (url.protocol === "http:" && url.hostname === "127.0.0.1"))
    )
      throw new Error("Use the exact secure application origin.");
    this.#origin = origin;
    this.#clock = now;
    this.#expiresAt = now() + pairingLifetimeMs;
    this.#secret = randomBytes(32);
  }

  localCode() {
    return this.#secret.toString("hex");
  }
  usable() {
    return !this.#revoked && this.#clock() < this.#expiresAt;
  }

  authorize(origin, command) {
    if (!this.usable() || this.#origin !== origin || !command || typeof command !== "object") return false;
    const keys = Object.keys(command);
    if (keys.some((key) => !["session", "sequence", "command", "source", "proof"].includes(key))) return false;
    const { session, sequence, command: action, source, proof } = command;
    if (
      typeof session !== "string" ||
      !identifier.test(session) ||
      !Number.isSafeInteger(sequence) ||
      sequence < 0 ||
      !companionCommands.includes(action) ||
      typeof proof !== "string" ||
      !codePattern.test(proof)
    )
      return false;
    if (
      ["preview", "start"].includes(action)
        ? typeof source !== "string" || !identifier.test(source)
        : source !== undefined
    )
      return false;
    if (
      this.#session === null
        ? action !== "pair" || sequence !== 0
        : action === "pair" || session !== this.#session || sequence <= this.#sequence
    )
      return false;
    const expected = createHmac("sha256", this.#secret)
      .update(pairingMessage({ origin, ...command }))
      .digest();
    if (!timingSafeEqual(expected, Buffer.from(proof, "hex"))) return false;
    this.#session = session;
    this.#sequence = sequence;
    if (action === "revoke") this.revoke();
    return true;
  }

  signResponse(status, body) {
    if (!this.usable() || !this.#session) return null;
    return createHmac("sha256", this.#secret)
      .update(JSON.stringify([1, this.#origin, this.#session, this.#sequence, status, body]))
      .digest("hex");
  }

  revoke() {
    this.#revoked = true;
    this.#secret.fill(0);
  }
}
