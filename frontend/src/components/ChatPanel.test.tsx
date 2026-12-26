/** The Study chat's side of Focus Cam check-ins: REBOT's question keeps its buttons until it is answered. */
import { act, useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ChatPanel, checkInRepliesFor, quickRepliesFor } from "@/components/ChatPanel";
import { RebotSessionProvider, useRebotSession, type ChatMessage, type RebotSessionValue } from "@/components/RebotSession";
import { FocusAwarenessContext, type FocusAwarenessValue } from "@/lib/useFocusAwareness";
import { installFakeSpeech } from "@/test/fakeSpeech";
import { render } from "@/test/render";
import type { AwarenessQuickReply, ProactiveResponse } from "@/types/rebot";

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...actual,
    getStoreCatalog: vi.fn(() => Promise.resolve({ items: [], categories: [], slots: [] })),
    getStreakStatus: vi.fn(() => import("@/test/streaks").then(({ streakStatus }) => streakStatus())),
    getStoreState: vi.fn(() =>
      Promise.resolve({ session_id: "student_default", coins: 0, owned_items: [], equipped_items: {} }),
    ),
    getProactiveGreeting: vi.fn(() => new Promise<ProactiveResponse>(() => {})),
    getConversationTurns: vi.fn(() => Promise.resolve({ session_id: "student_default", turns: [] })),
    streamChat: vi.fn(),
  };
});

const REPLIES: AwarenessQuickReply[] = [
  { id: "studying", label: "Studying", action: "studying" },
  { id: "just_a_break", label: "Just a break", action: "just_a_break", duration_minutes: 5 },
  { id: "not_now", label: "Not now", action: "not_now" },
  { id: "false_alarm", label: "That's not right", action: "false_alarm" },
];

const newCheckIn = (status: "open" | "closed"): Omit<ChatMessage, "id"> => ({
  role: "rebot",
  kind: "checkin",
  text: "Looks like you're on your phone for a bit. Studying, or a little break?",
  status: "done",
  checkIn: { replies: REPLIES, status },
});
const checkInMessage = (status: "open" | "closed"): ChatMessage => ({ id: "m1", ...newCheckIn(status) });

describe("checkInRepliesFor", () => {
  it("offers a check-in's buttons only while it is open", () => {
    expect(checkInRepliesFor(checkInMessage("open"))).toEqual(REPLIES);
    expect(checkInRepliesFor(checkInMessage("closed"))).toEqual([]);
    expect(checkInRepliesFor({ ...checkInMessage("open"), kind: "chat" })).toEqual([]);
    expect(checkInRepliesFor(undefined)).toEqual([]);
  });

  it("never mixes the study chips into a check-in", () => {
    expect(quickRepliesFor(checkInMessage("open"))).toEqual([]);
  });
});

let session: RebotSessionValue;
function SessionProbe() {
  const value = useRebotSession();
  useEffect(() => {
    session = value;
  });
  return null;
}

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

describe("ChatPanel with a check-in", () => {
  function setup() {
    installFakeSpeech();
    const respond = vi.fn<FocusAwarenessValue["respond"]>();
    const awareness = { respond } as unknown as FocusAwarenessValue;
    render(
      <RebotSessionProvider>
        <FocusAwarenessContext.Provider value={awareness}>
          <ChatPanel />
          <SessionProbe />
        </FocusAwarenessContext.Provider>
      </RebotSessionProvider>,
    );
    return { respond };
  }
  const buttons = () => [...document.querySelectorAll('[data-testid="checkin-replies"] button')];

  it("shows the question's buttons, and picking one answers through Focus Awareness", async () => {
    const { respond } = setup();
    await act(async () => {
      session.addMessage(newCheckIn("open"));
    });
    expect(buttons().map((b) => b.textContent)).toEqual(["Studying", "Just a break", "Not now", "That's not right"]);
    await act(async () => (buttons()[0] as HTMLButtonElement).click());
    expect(respond).toHaveBeenCalledWith(REPLIES[0]);
  });

  it("keeps the buttons under the open question even after more chat, and drops them once it closes", async () => {
    setup();
    let id = "";
    await act(async () => {
      id = session.addMessage(newCheckIn("open"));
      session.addMessage({ role: "rebot", kind: "checkin", text: "Another line.", status: "done" });
    });
    expect(buttons()).toHaveLength(4);
    await act(async () =>
      session.editMessage(id, (m) => ({ ...m, checkIn: m.checkIn && { ...m.checkIn, status: "closed" } })),
    );
    expect(buttons()).toHaveLength(0);
  });
});
