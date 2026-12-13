import { BrowserHandAdapter } from "@/watchglass/hand-provider";
import { ChartTransferGesture } from "@/reach/chart-transfer-gesture";

type Posture = "open" | "fist" | "soft-open" | "soft-fist" | "middle" | "lost" | "two" | "changed";
export function createChartGestureFixture(receiver = false) {
  const adapter = new BrowserHandAdapter({
    providerGeneration: 1,
    cameraLeaseId: "camera",
    cameraFrameVersion: 1,
    mirrorTransform: "NONE",
  });
  const gesture = new ChartTransferGesture(receiver);
  const point = (x: number, y: number) => ({ x, y, z: 0 });
  const hand = (closed: number) => [
    point(0.5, 0.66),
    point(0.44, 0.57),
    point(0.39, 0.52),
    point(0.37, 0.47),
    point(0.24, 0.33),
    ...[0.4, 0.46, 0.53, 0.6].flatMap((x, i) => [
      point(x, 0.5),
      point(x, 0.43),
      point(x, 0.38),
      point(x, closed > i ? 0.49 : 0.33),
    ]),
  ];
  const sample = (at: number, posture: Posture, canRelease = true) => {
    const points = hand(posture === "fist" ? 4 : posture === "soft-fist" ? 3 : posture === "middle" ? 2 : 0);
    if (posture === "soft-open" || posture === "soft-fist") points[20].y = 0.395;
    const landmarks = posture === "lost" ? [] : posture === "two" ? [points, hand(0)] : [points];
    const observation = adapter.envelope({ landmarks, handedness: [] }, at, at, 640, 480);
    if (posture === "changed") observation.hands[0].trackGeneration++;
    return gesture.observe(observation, canRelease);
  };
  return sample;
}
