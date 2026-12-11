// @sounding-line-registration owner=project-crossdeck suite=unit.crossdeck contracts=crossdeck.phase2.continuity
import { expect, it } from "vitest";
import { deviceMatchCode } from "./experiences";

const phone = { surfaceSessionId: "screen1aabc123", voyageId: "voyage", label: "Phone" };
const secondPhone = { surfaceSessionId: "screen2babc123", voyageId: "voyage", label: " phone " };

it("keeps the screen code available before another same-named device is known", () => {
  expect(deviceMatchCode(phone, [phone, { ...secondPhone, voyageId: "other-voyage" }])).toEqual({
    code: "ABC123",
    duplicateName: false,
  });
});

it("extends colliding codes and resolves them independently of the viewer's roster order", () => {
  expect(deviceMatchCode(phone, [secondPhone, phone])).toEqual({ code: "1AABC123", duplicateName: true });
  expect(deviceMatchCode(secondPhone, [phone, secondPhone])).toEqual({ code: "2BABC123", duplicateName: true });
});

it("uses only the short code when another same-named device already has a different suffix", () => {
  const other = { ...secondPhone, surfaceSessionId: "screen2bdef987" };
  expect(deviceMatchCode(phone, [phone, other])).toEqual({ code: "ABC123", duplicateName: true });
  expect(deviceMatchCode(other, [other, phone])).toEqual({ code: "DEF987", duplicateName: true });
});
