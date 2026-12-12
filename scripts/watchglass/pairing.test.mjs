import { createHmac } from "node:crypto";
import assert from "node:assert/strict";
import test from "node:test";
import { WatchglassPairing, pairingLifetimeMs, pairingMessage } from "./pairing.mjs";

const origin = "https://voyagewright.example";
const session = "mON9N7vp3jIQi8jyiUSdFw";
const other = "nON9N7vp3jIQi8jyiUSdFw";
function command(pair, action, sequence, override = {}) {
  const payload = { session, sequence, command: action, ...override };
  const proof = createHmac("sha256", Buffer.from(pair.localCode(), "hex"))
    .update(pairingMessage({ origin, ...payload }))
    .digest("hex");
  return { ...payload, proof };
}

test("pairing binds origin, session, purpose and sequence", () => {
  const pair = new WatchglassPairing(origin);
  const first = command(pair, "pair", 0);
  assert.equal(pair.authorize("https://other.example", first), false);
  assert.equal(pair.authorize(origin, { ...first, proof: "0".repeat(64) }), false);
  assert.equal(pair.authorize(origin, first), true);
  assert.equal(pair.authorize(origin, first), false);
  assert.equal(pair.authorize(origin, command(pair, "list", 1, { session: other })), false);
  assert.equal(pair.authorize(origin, command(pair, "list", 1)), true);
  const body = JSON.stringify({ windows: [] });
  const proof = createHmac("sha256", Buffer.from(pair.localCode(), "hex"))
    .update(JSON.stringify([1, origin, session, 1, 200, body]))
    .digest("hex");
  assert.equal(pair.signResponse(200, body), proof);
  assert.notEqual(pair.signResponse(200, JSON.stringify({ windows: ["replacement"] })), proof);
  assert.equal(pair.authorize(origin, command(pair, "frame", 1)), false);
  assert.equal(pair.authorize(origin, command(pair, "list", 2, { source: other })), false);
  assert.equal(pair.authorize(origin, command(pair, "revoke", 2)), true);
  assert.equal(pair.authorize(origin, command(pair, "frame", 3)), false);
});

test("expired codes cannot pair again", () => {
  let now = 123;
  const pair = new WatchglassPairing(origin, () => now);
  now += pairingLifetimeMs;
  assert.equal(pair.authorize(origin, command(pair, "pair", 0)), false);
});
