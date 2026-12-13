// @sounding-line-registration owner=project-crossdeck suite=unit.crossdeck contracts=crossdeck.phase2.continuity
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ChartGestureCamera } from "./ChartGestureCamera";

const camera = vi.hoisted(() => ({
  start: vi.fn(),
  stop: vi.fn(),
  observe: undefined as ((hands?: unknown[]) => void) | undefined,
  phase: vi.fn(),
  update: undefined as ((state: string) => void) | undefined,
}));
vi.mock("@/reach/browser-runtime", () => ({
  ReachBrowserRuntime: class {
    constructor(_video: HTMLVideoElement, _observe: (value: unknown) => void, update: (state: string) => void) {
      camera.observe = (hands = []) => _observe({ hands, monotonicCaptureTime: 500 });
      camera.update = update;
    }
    start = camera.start;
    stop = camera.stop;
  },
}));

vi.mock("@/reach/chart-transfer-gesture", () => ({
  ChartTransferGesture: class {
    observe = camera.phase;
  },
}));

afterEach(cleanup);

it("ends the held Chart when device settings disable the camera", () => {
  const suspend = vi.fn();
  const props = {
    sourceKey: "chart:edition:source",
    incomingId: null,
    holding: true,
    hold: vi.fn(),
    release: vi.fn(),
    suspend,
  };
  const view = render(<ChartGestureCamera {...props} enabled />);
  expect(camera.start).toHaveBeenCalledOnce();

  view.rerender(<ChartGestureCamera {...props} enabled={false} />);
  expect(camera.stop).toHaveBeenCalledOnce();
  expect(suspend).toHaveBeenCalledOnce();
  view.unmount();
});

it("reports suspension once when a terminal runtime status is followed by teardown", () => {
  const suspend = vi.fn();
  const view = render(
    <ChartGestureCamera
      enabled
      sourceKey="chart:edition:source"
      incomingId={null}
      holding
      hold={vi.fn()}
      release={vi.fn()}
      suspend={suspend}
    />,
  );
  act(() => camera.update?.("SUSPENDED"));
  view.unmount();
  expect(suspend).toHaveBeenCalledOnce();
});

it("shows recovery for the interrupted incoming Chart and clears it on release or a changed transfer", () => {
  const release = vi.fn();
  const props = {
    enabled: true,
    sourceKey: null,
    holding: false,
    hold: vi.fn(),
    release,
    suspend: vi.fn(),
  };
  const text = "Gesture interrupted. Make a fist, then open your hand to receive the Chart.";
  const view = render(<ChartGestureCamera {...props} incomingId="chart-a" />);
  expect(screen.queryByText(text)).toBeNull();

  camera.phase.mockReturnValue("INTERRUPTED");
  act(() => camera.observe?.());
  expect(screen.getByText(text).closest('[role="status"]')).not.toBeNull();
  expect(release).not.toHaveBeenCalled();

  camera.phase.mockReturnValue("RELEASED");
  act(() => camera.observe?.());
  expect(release).toHaveBeenCalledExactlyOnceWith("chart-a", new Date(performance.timeOrigin + 500).toISOString());
  expect(screen.queryByText(text)).toBeNull();

  view.rerender(<ChartGestureCamera {...props} incomingId="chart-b" />);
  camera.phase.mockReturnValue("INTERRUPTED");
  act(() => camera.observe?.());
  expect(screen.getByText(text)).toBeTruthy();

  view.rerender(<ChartGestureCamera {...props} incomingId="chart-c" />);
  expect(screen.queryByText(text)).toBeNull();
});

it("requires a fresh acquisition before showing readiness again after a held Chart expires", () => {
  const hold = vi.fn();
  const text = "Ready to pick up this Chart.";
  const props = {
    enabled: true,
    sourceKey: "chart:edition:source",
    incomingId: null,
    hold,
    release: vi.fn(),
    suspend: vi.fn(),
  };
  const view = render(<ChartGestureCamera {...props} holding={false} />);

  camera.phase.mockReturnValue("READY");
  act(() => camera.observe?.());
  expect(screen.getByText(text)).toBeTruthy();

  camera.phase.mockReturnValue("HELD");
  act(() => camera.observe?.());
  expect(hold).toHaveBeenCalledExactlyOnceWith(new Date(performance.timeOrigin + 500).toISOString());
  view.rerender(<ChartGestureCamera {...props} holding />);

  view.rerender(<ChartGestureCamera {...props} holding={false} />);
  expect(screen.queryByText(text)).toBeNull();

  camera.phase.mockReturnValue("READY");
  act(() => camera.observe?.());
  expect(screen.getByText(text)).toBeTruthy();
});

it("clears pickup readiness when the observation gate rejects a frame", () => {
  const hold = vi.fn();
  const text = "Ready to pick up this Chart.";
  render(
    <ChartGestureCamera
      enabled
      sourceKey="chart:edition:source"
      incomingId={null}
      holding={false}
      hold={hold}
      release={vi.fn()}
      suspend={vi.fn()}
    />,
  );

  camera.phase.mockReturnValue("READY");
  act(() => camera.observe?.());
  expect(screen.getByText(text)).toBeTruthy();

  act(() => camera.update?.("STALE_OR_INVALID_OBSERVATION"));
  expect(screen.queryByText(text)).toBeNull();
  expect(hold).not.toHaveBeenCalled();
});

it("keeps readiness bound to the selected Chart, even when returning before another frame", () => {
  const text = "Ready to pick up this Chart.";
  const props = {
    enabled: true,
    incomingId: null,
    holding: false,
    hold: vi.fn(),
    release: vi.fn(),
    suspend: vi.fn(),
  };
  const view = render(<ChartGestureCamera {...props} sourceKey="chart-a:edition:source" />);
  camera.phase.mockReturnValue("READY");
  act(() => camera.observe?.());
  expect(screen.getByText(text)).toBeTruthy();

  view.rerender(<ChartGestureCamera {...props} sourceKey="chart-b:edition:source" />);
  expect(screen.queryByText(text)).toBeNull();
  view.rerender(<ChartGestureCamera {...props} sourceKey="chart-a:edition:source" />);
  expect(screen.queryByText(text)).toBeNull();

  camera.phase.mockReturnValue("ACQUIRING");
  act(() => camera.observe?.());
  expect(screen.queryByText(text)).toBeNull();
  expect(props.hold).not.toHaveBeenCalled();
});

it("explains a competing hand during pickup and clears the cue after a fresh acquisition", () => {
  const suspend = vi.fn();
  const text = "More than one hand detected. Show one open hand to pick up the Chart again.";
  const props = {
    enabled: true,
    sourceKey: "chart:edition:source",
    incomingId: null,
    hold: vi.fn(),
    release: vi.fn(),
    suspend,
  };
  const view = render(<ChartGestureCamera {...props} holding />);
  act(() => camera.observe?.([{}, {}]));
  expect(suspend).toHaveBeenCalledOnce();

  view.rerender(<ChartGestureCamera {...props} holding={false} />);
  expect(screen.getByText(text).closest('[role="status"]')).not.toBeNull();
  expect(screen.queryByText("Ready to pick up this Chart.")).toBeNull();
  camera.phase.mockReturnValue("READY");
  act(() => camera.observe?.([{}]));
  expect(screen.queryByText(text)).toBeNull();
  expect(screen.getByText("Ready to pick up this Chart.")).toBeTruthy();
});
