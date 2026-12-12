const endpoint = "http://127.0.0.1:41792/v1/watchglass";
type Command = "pair" | "list" | "preview" | "start" | "frame" | "stop" | "revoke";
export type WindowChoice = { id: string; name: string };
export type WindowFrame = { jpeg: string; geometry: [number, number, number, number]; sequence: number };

export async function connectWindowsCompanion(code: string, signal: AbortSignal) {
  const clean = code.trim().toLowerCase();
  if (!window.isSecureContext || !/^[a-f0-9]{64}$/.test(clean)) throw new Error("PAIRING_CODE_INVALID");
  const codeBytes = Uint8Array.from(clean.match(/../g)!, (byte) => Number.parseInt(byte, 16));
  const key = await crypto.subtle.importKey("raw", codeBytes, { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
    "verify",
  ]);
  codeBytes.fill(0);
  const session = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
  let sequence = 0;
  let closed = false;
  let lastFrameSequence = -1;

  async function send<T>(command: Command, source?: string, active = signal): Promise<T> {
    if (closed || active.aborted) throw new Error("COMPANION_CLOSED");
    const requestSequence = sequence++;
    const message = JSON.stringify([1, window.location.origin, session, requestSequence, command, source ?? null]);
    const signed = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
    const proof = Array.from(new Uint8Array(signed), (byte) => byte.toString(16).padStart(2, "0")).join("");
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ session, sequence: requestSequence, command, source, proof }),
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.any([active, AbortSignal.timeout(command === "list" ? 14000 : 2500)]),
    });
    if (!response.ok) throw new Error("WINDOW_SOURCE_UNAVAILABLE");
    if (command === "revoke") return undefined as T;
    const receipt = response.headers.get("Watchglass-Proof") ?? "";
    const byteLength = Number(response.headers.get("content-length"));
    if (!/^[a-f0-9]{64}$/.test(receipt) || !Number.isSafeInteger(byteLength) || byteLength < 2 || byteLength > 365000)
      throw new Error("WINDOW_RESPONSE_INVALID");
    const text = await response.text();
    if (new TextEncoder().encode(text).length !== byteLength) throw new Error("WINDOW_RESPONSE_INVALID");
    const signature = Uint8Array.from(receipt.match(/../g)!, (byte) => Number.parseInt(byte, 16));
    const responseMessage = JSON.stringify([
      1,
      window.location.origin,
      session,
      requestSequence,
      response.status,
      text,
    ]);
    if (!(await crypto.subtle.verify("HMAC", key, signature, new TextEncoder().encode(responseMessage))))
      throw new Error("WINDOW_RESPONSE_UNTRUSTED");
    return JSON.parse(text) as T;
  }

  await send("pair");
  return {
    windows: async () => (await send<{ windows: WindowChoice[] }>("list")).windows,
    async preview(id: string) {
      const frame = await send<WindowFrame>("preview", id);
      lastFrameSequence = frame.sequence;
      return frame;
    },
    start: async (id: string) => {
      await send("start", id);
    },
    async frame() {
      const frame = await send<WindowFrame>("frame");
      if (!Number.isSafeInteger(frame.sequence) || frame.sequence <= lastFrameSequence)
        throw new Error("WINDOW_FRAME_REPLAYED");
      lastFrameSequence = frame.sequence;
      return frame;
    },
    async close() {
      if (closed) return;
      const result = send("revoke", undefined, new AbortController().signal);
      closed = true;
      await result.catch(() => undefined);
    },
  };
}
