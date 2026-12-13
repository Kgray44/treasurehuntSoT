// @sounding-line-registration owner=project-crossdeck suite=unit.crossdeck contracts=crossdeck.phase2.continuity
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CrossdeckHandoff } from "./CrossdeckHandoff";
import { storageKey } from "@/crossdeck/client";
import type { SyncSnapshot } from "@/crossdeck/sync-contracts";
vi.mock("./ChartGesturePreference", () => ({ useChartGestureEnabled: () => mocks.gestureEnabled }));
vi.mock("./ChartGestureCamera", () => ({
  ChartGestureCamera: ({ sourceKey, hold }: { sourceKey: string | null; hold: (observedAt: string) => void }) =>
    sourceKey ? <button onClick={() => hold("2026-12-02T09:00:00.000Z")}>Simulate a camera grab</button> : null,
}));

const mocks = vi.hoisted(() => ({
  gestureEnabled: false,
  hapticStatus: vi.fn(() => ({ availability: "AVAILABLE" })),
  requestHaptic: vi.fn(),
  cancelHaptic: vi.fn(),
  next: null as null | ((snapshot: SyncSnapshot) => void),
  failed: null as null | ((error: Error) => void),
  unsubscribe: vi.fn(),
  send: vi.fn(),
}));
vi.mock("@/sextant/web-runtime", () => ({
  webSextantRuntime: () => ({
    status: mocks.hapticStatus,
    haptics: { request: mocks.requestHaptic, cancelConsumer: mocks.cancelHaptic },
  }),
}));
vi.mock("@/crossdeck/transport", () => ({
  SyncTransportError: class extends Error {
    constructor(
      message: string,
      public status = 503,
    ) {
      super(message);
    }
  },
  createHttpSyncTransport: () => ({
    subscribe: (next: typeof mocks.next, failed: typeof mocks.failed) => {
      mocks.next = next;
      mocks.failed = failed;
      return mocks.unsubscribe;
    },
    send: mocks.send,
  }),
}));
beforeEach(() => {
  vi.clearAllMocks();
  mocks.send.mockReset();
  mocks.next = null;
  mocks.gestureEnabled = false;
  mocks.failed = null;
  sessionStorage.setItem(storageKey("voyage"), "surface");
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ surfaces: [] }))));
});
it("aborts an in-flight command and ignores old session callbacks after replacement", async () => {
  const initial: SyncSnapshot = {
    revision: 2,
    nextSequence: 1,
    surfaceId: "surface",
    voyageId: "voyage",
    observedAt: new Date().toISOString(),
    focus: {},
    presentations: [],
    handoffs: [
      {
        id: "handoff",
        sourceId: "other",
        targetId: "surface",
        object: { family: "NOTE", objectId: "note", version: "version" },
        context: {},
        mode: "SEND_VIEW",
        title: "Private note",
        visibility: "PRIVATE",
        state: "OFFERED",
        requestedAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 120000).toISOString(),
      },
    ],
  };
  let resolve!: (snapshot: SyncSnapshot) => void;
  mocks.send.mockImplementation(
    () =>
      new Promise<SyncSnapshot>((done) => {
        resolve = done;
      }),
  );
  const view = render(
    <CrossdeckHandoff voyageId="voyage" csrfToken="first" object={null} context={{}} resume={vi.fn()} />,
  );
  await act(async () => mocks.next!(initial));
  const obsolete = mocks.next!;
  fireEvent.click(screen.getByRole("button", { name: "Receive Private note" }));
  const commandSignal = mocks.send.mock.calls[0][1] as AbortSignal;
  view.rerender(<CrossdeckHandoff voyageId="voyage" csrfToken="second" object={null} context={{}} resume={vi.fn()} />);
  expect(commandSignal.aborted).toBe(true);
  expect(mocks.unsubscribe).toHaveBeenCalledOnce();
  await act(async () => {
    obsolete(initial);
    resolve(initial);
  });
  expect(screen.queryByRole("button", { name: "Receive Private note" })).not.toBeInTheDocument();
  await act(async () => mocks.next!({ ...initial, revision: 3 }));
  expect(screen.getByRole("button", { name: "Receive Private note" })).toBeEnabled();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});
it("clears offers during a failed refresh and restores an unchanged authoritative reconnect snapshot", async () => {
  const snapshot: SyncSnapshot = {
    revision: 2,
    nextSequence: 1,
    surfaceId: "surface",
    voyageId: "voyage",
    observedAt: new Date().toISOString(),
    focus: {},
    presentations: [],
    handoffs: [
      {
        id: "handoff",
        sourceId: "other",
        targetId: "surface",
        object: { family: "NOTE", objectId: "note", version: "version" },
        context: {},
        mode: "SEND_VIEW",
        title: "Private note",
        visibility: "PRIVATE",
        state: "OFFERED",
        requestedAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 120000).toISOString(),
      },
    ],
  };
  const connectionChanged = vi.fn();
  render(
    <CrossdeckHandoff
      voyageId="voyage"
      csrfToken="csrf"
      object={null}
      context={{}}
      resume={vi.fn()}
      onConnectionChange={connectionChanged}
    />,
  );
  expect(connectionChanged).toHaveBeenLastCalledWith("connecting");
  await act(async () => mocks.next!(snapshot));
  expect(connectionChanged).toHaveBeenLastCalledWith("live");
  expect(screen.getByRole("button", { name: "Receive Private note" })).toBeEnabled();
  await act(async () => mocks.failed!(new Error("Network interrupted")));
  expect(connectionChanged).toHaveBeenLastCalledWith("reconnecting");
  expect(screen.queryByRole("button", { name: "Receive Private note" })).not.toBeInTheDocument();
  await act(async () => mocks.next!({ ...snapshot, observedAt: new Date().toISOString() }));
  expect(connectionChanged).toHaveBeenLastCalledWith("live");
  expect(screen.getByRole("button", { name: "Receive Private note" })).toBeEnabled();
  expect(screen.getByRole("status")).toHaveTextContent("Connection restored");
  cleanup();
  expect(mocks.unsubscribe).toHaveBeenCalledOnce();
});

it("projects browser offline immediately and requires an authoritative snapshot after connectivity returns", async () => {
  const browserOnline = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  const connectionChanged = vi.fn();
  const snapshot: SyncSnapshot = {
    revision: 2,
    nextSequence: 1,
    surfaceId: "surface",
    voyageId: "voyage",
    observedAt: new Date().toISOString(),
    focus: {},
    presentations: [],
    handoffs: [],
  };
  try {
    render(
      <CrossdeckHandoff
        voyageId="voyage"
        csrfToken="csrf"
        object={null}
        context={{}}
        resume={vi.fn()}
        onConnectionChange={connectionChanged}
      />,
    );
    await act(async () => mocks.next!(snapshot));
    expect(connectionChanged).toHaveBeenLastCalledWith("live");
    browserOnline.mockReturnValue(false);
    await act(async () => mocks.failed!(new Error("Connection interrupted")));
    expect(connectionChanged).toHaveBeenLastCalledWith("offline");
    await act(async () => mocks.next!(snapshot));
    expect(connectionChanged).toHaveBeenLastCalledWith("offline");
    browserOnline.mockReturnValue(true);
    await act(async () => window.dispatchEvent(new Event("online")));
    expect(connectionChanged).toHaveBeenLastCalledWith("offline");
    await act(async () => mocks.next!({ ...snapshot, observedAt: new Date().toISOString() }));
    expect(connectionChanged).toHaveBeenLastCalledWith("live");
  } finally {
    browserOnline.mockRestore();
  }
});

it("starts the canonical transport when contextual pairing registers this mounted screen", async () => {
  sessionStorage.removeItem(storageKey("voyage"));
  render(<CrossdeckHandoff voyageId="voyage" csrfToken="csrf" object={null} context={{}} resume={vi.fn()} />);
  expect(mocks.next).toBeNull();
  await act(async () => {
    sessionStorage.setItem(storageKey("voyage"), "surface");
    window.dispatchEvent(new Event("crossdeck-surface-changed"));
  });
  expect(mocks.next).toBeTypeOf("function");
});

it("does not acknowledge until the version-bound receiver presentation and rendered frame settle", async () => {
  let presented!: () => void;
  const resume = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        presented = resolve;
      }),
  );
  const object = { family: "NOTE" as const, objectId: "note", version: "published" };
  const snapshot: SyncSnapshot = {
    revision: 5,
    nextSequence: 2,
    surfaceId: "surface",
    voyageId: "voyage",
    observedAt: new Date().toISOString(),
    focus: {},
    presentations: [
      {
        object,
        title: "Released letter",
        visibility: "PRIVATE",
        custody: "other",
        focus: "surface",
        context: { blockId: "note" },
        views: { other: "MOVE_CUSTODY", surface: "SEND_VIEW" },
        revision: 5,
      },
    ],
    handoffs: [
      {
        id: "accepted",
        sourceId: "other",
        targetId: "surface",
        object,
        context: { blockId: "note" },
        mode: "SEND_VIEW",
        title: "Released letter",
        visibility: "PRIVATE",
        state: "COMMITTED",
        requestedAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 120000).toISOString(),
      },
    ],
  };
  mocks.send.mockResolvedValue({
    ...snapshot,
    revision: 6,
    handoffs: [{ ...snapshot.handoffs[0], state: "ACKNOWLEDGED" }],
  });
  render(<CrossdeckHandoff voyageId="voyage" csrfToken="csrf" object={null} context={{}} resume={resume} />);
  await act(async () => mocks.next!(snapshot));
  expect(resume).toHaveBeenCalledWith(object, { blockId: "note" }, { mode: "SEND_VIEW", readOnly: true });
  expect(mocks.send).not.toHaveBeenCalled();
  await act(async () => presented());
  await waitFor(() => expect(mocks.send).toHaveBeenCalledOnce());
  expect(mocks.send.mock.calls[0][0].payload).toEqual({ action: "acknowledge", handoffId: "accepted" });
});

it("keeps an explicit Journal purpose when an older artifact view remains recoverable", async () => {
  const resume = vi.fn();
  const object = { family: "ARTIFACT" as const, objectId: "compass", version: "published" };
  const snapshot: SyncSnapshot = {
    revision: 5,
    nextSequence: 2,
    surfaceId: "surface",
    voyageId: "voyage",
    observedAt: new Date().toISOString(),
    focus: {},
    presentations: [
      {
        object,
        title: "Compass",
        visibility: "PRIVATE",
        custody: "other",
        focus: "surface",
        context: {},
        views: { other: "MOVE_CUSTODY", surface: "SEND_VIEW" },
        revision: 5,
      },
    ],
    handoffs: [],
  };
  const view = render(
    <CrossdeckHandoff
      voyageId="voyage"
      csrfToken="csrf"
      object={null}
      context={{}}
      followingFamily="NOTE"
      resume={resume}
    />,
  );
  await act(async () => mocks.next!(snapshot));
  expect(resume).not.toHaveBeenCalled();
  expect(screen.getByText("Compass · Read-only companion view")).toBeInTheDocument();
  view.rerender(
    <CrossdeckHandoff
      voyageId="voyage"
      csrfToken="csrf"
      object={null}
      context={{}}
      followingFamily="ARTIFACT"
      resume={resume}
    />,
  );
  await act(async () => mocks.next!({ ...snapshot, revision: 6 }));
  await waitFor(() => expect(resume).toHaveBeenCalledWith(object, {}, { mode: "SEND_VIEW", readOnly: true }));
  expect(mocks.send).not.toHaveBeenCalled();
});

it("opens the claimant picker without retiring the Chart or sending when two devices see the release", async () => {
  mocks.gestureEnabled = true;
  const observedAt = new Date().toISOString();
  const object = { family: "MAP", objectId: "chart", version: "released-edition" } as const;
  const paired = [
    {
      surfaceId: "phone",
      surfaceSessionId: "session-phone",
      voyageId: "voyage",
      label: "Phone",
      presence: "ACTIVE",
      role: "CHART",
    },
    {
      surfaceId: "tablet",
      surfaceSessionId: "session-tablet",
      voyageId: "voyage",
      label: "Tablet",
      presence: "ACTIVE",
      role: "CHART",
    },
  ];
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ surfaces: paired }))));
  const initial: SyncSnapshot = {
    revision: 2,
    nextSequence: 1,
    surfaceId: "surface",
    voyageId: "voyage",
    observedAt,
    focus: {},
    presentations: [],
    handoffs: [],
  };
  const armed = {
    ...initial,
    revision: 3,
    nextSequence: 2,
    gesture: {
      id: "gesture",
      sourceId: "surface",
      expiresAt: new Date(Date.parse(observedAt) + 12_000).toISOString(),
    },
  };
  mocks.send.mockResolvedValueOnce(armed);
  render(
    <CrossdeckHandoff voyageId="voyage" csrfToken="csrf" object={object} context={{}} gestureSource resume={vi.fn()} />,
  );
  const dialog = screen.getByRole<HTMLDialogElement>("dialog", { hidden: true });
  dialog.showModal = () => {
    dialog.open = true;
  };
  dialog.close = () => {
    dialog.open = false;
  };
  await act(async () => mocks.next!(initial));
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Simulate a camera grab" })));
  await act(async () =>
    mocks.next!({
      ...armed,
      revision: 4,
      gesture: { ...armed.gesture, decisionAt: observedAt, receiverCount: 2, claimingReceiverIds: ["phone", "tablet"] },
    }),
  );
  expect(mocks.requestHaptic).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ cue: "TICK", purpose: "Chart picked up" }),
  );
  const picker = await screen.findByRole("dialog", { name: "Send this view" });
  expect(picker).toBeVisible();
  expect(screen.getByRole("radio", { name: /^Phone/ })).toBeEnabled();
  expect(screen.getByRole("radio", { name: /^Tablet/ })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Send view" })).toBeDisabled();
  expect(mocks.send.mock.calls.map(([command]) => command.payload.action)).toEqual(["gesture-arm"]);
});

it("explains when a newer sync already retired the pickup before its response arrived", async () => {
  mocks.gestureEnabled = true;
  const observedAt = new Date().toISOString();
  const initial: SyncSnapshot = {
    revision: 2,
    nextSequence: 1,
    surfaceId: "surface",
    voyageId: "voyage",
    observedAt,
    focus: {},
    presentations: [],
    handoffs: [],
  };
  const object = { family: "MAP", objectId: "chart", version: "released-edition" } as const;
  const response = Promise.withResolvers<SyncSnapshot>();
  mocks.send.mockReturnValueOnce(response.promise);
  render(
    <CrossdeckHandoff voyageId="voyage" csrfToken="csrf" object={object} context={{}} gestureSource resume={vi.fn()} />,
  );
  act(() => mocks.next!(initial));
  fireEvent.click(screen.getByRole("button", { name: "Simulate a camera grab" }));
  expect(mocks.send).toHaveBeenCalledOnce();
  act(() => mocks.next!({ ...initial, revision: 4, nextSequence: 2 }));
  await act(async () => {
    response.resolve({
      ...initial,
      revision: 3,
      nextSequence: 2,
      gesture: { id: "old-pickup", sourceId: "surface", expiresAt: observedAt },
    });
  });
  expect(screen.getByText("The Chart stayed here. Pick it up again or use the Send button.")).toBeVisible();
  expect(screen.queryByText(/^Chart in hand\./u)).toBeNull();
  expect(mocks.requestHaptic).not.toHaveBeenCalled();
});

it.each([1, 2])(
  "retries the same acknowledgment after losing %i replies without reopening the Chart",
  async (lostReplies) => {
    const object = { family: "MAP", objectId: "chart", version: "published-version" } as const;
    const snapshot: SyncSnapshot = {
      revision: 5,
      nextSequence: 2,
      surfaceId: "surface",
      voyageId: "voyage",
      observedAt: new Date().toISOString(),
      focus: {},
      presentations: [
        {
          object,
          title: "Released Chart",
          visibility: "PERSONAL",
          custody: "other",
          focus: "other",
          views: { surface: "SEND_VIEW" },
          context: {},
          revision: 1,
        },
      ],
      handoffs: [
        {
          id: "accepted",
          sourceId: "other",
          targetId: "surface",
          object,
          context: {},
          mode: "SEND_VIEW",
          title: "Released Chart",
          visibility: "PERSONAL",
          state: "COMMITTED",
          requestedAt: new Date().toISOString(),
          expiresAt: new Date(Date.now() + 120000).toISOString(),
        },
      ],
    };
    for (let i = 0; i < lostReplies; i++) mocks.send.mockRejectedValueOnce(new TypeError("Response lost"));
    mocks.send.mockResolvedValueOnce({
      ...snapshot,
      revision: 6,
      nextSequence: 3,
      handoffs: [{ ...snapshot.handoffs[0], state: "ACKNOWLEDGED" }],
    });
    const resume = vi.fn();
    render(<CrossdeckHandoff voyageId="voyage" csrfToken="csrf" object={null} context={{}} resume={resume} />);
    await act(async () => mocks.next!(snapshot));

    if (lostReplies === 2) {
      const retry = await screen.findByRole("button", { name: "Check and retry transfer" });
      expect(screen.getByText("Your view is open. Delivery confirmation is pending.")).toBeVisible();
      expect(mocks.send).toHaveBeenCalledTimes(2);
      fireEvent.click(retry);
    }
    await waitFor(() => expect(mocks.send).toHaveBeenCalledTimes(lostReplies + 1));
    const [first] = mocks.send.mock.calls[0];
    expect(first.payload).toEqual({ action: "acknowledge", handoffId: "accepted" });
    expect(mocks.send.mock.calls.map(([input]) => input)).toEqual(Array(lostReplies + 1).fill(first));
    expect(resume).toHaveBeenCalledOnce();
  },
);
