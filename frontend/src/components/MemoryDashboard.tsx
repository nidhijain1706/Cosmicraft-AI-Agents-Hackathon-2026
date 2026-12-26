"use client";

/**
 * Memory Dashboard (PRD FR-17, AC-5): what REBOT remembers and how REBOT feels.
 *
 * - Loads `GET /v1/memory` and reloads whenever the session reports a memory
 *   change (chat extractions, focus sprints, Simon Says), so it stays live.
 * - Mood plus Energy, Playfulness and Warmth meters.
 * - Memories grouped by category, each with inline Edit and Delete.
 * - Reset All asks for confirmation first, then shows the empty state.
 */

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

import { useRebotSession, useRebotStore, useRebotStreaks } from "@/components/RebotSession";
import { ApiError, deleteMemory, listMemories, resetMemories, updateMemory } from "@/lib/api";
import { MEMORY_CATEGORIES, type MemoryCategory, type MemoryFact, type PersonalityState } from "@/types/rebot";

export const CATEGORY_LABELS: Readonly<Record<MemoryCategory, string>> = {
  profile: "About you",
  subject: "Subjects",
  preference: "Preferences",
  game_result: "Games",
  focus_stat: "Focus",
  goal: "Goals",
};

const METERS = [
  { key: "energy", label: "Energy", bar: "bg-tb-ink" },
  { key: "playfulness", label: "Playfulness", bar: "bg-tb-ink" },
  { key: "warmth", label: "Warmth", bar: "bg-tb-ink" },
] as const;

/** `current_subject` -> `Current subject`. */
export function humanizeKey(key: string): string {
  const words = key.replace(/[_-]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : key;
}

/** `refocusRef` value meaning "focus the dashboard heading". */
const HEADING = "#heading";

function clampMeter(value: number): number {
  return Number.isFinite(value) ? Math.round(Math.min(100, Math.max(0, value))) : 0;
}

const FOCUS_RING = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tb-cobalt";
const SMALL_BUTTON =
  "rounded-full px-3 py-1.5 text-[16.5px] font-medium transition-colors aria-disabled:cursor-not-allowed aria-disabled:opacity-50";

interface Loaded {
  /** Which request this result belongs to. */
  key: string;
  memories: MemoryFact[];
  personality: PersonalityState | null;
  error: string | null;
}

function loadError(error: unknown): string {
  if (error instanceof ApiError && error.status > 0) {
    return `Couldn't load REBOT's memory (HTTP ${error.status}).`;
  }
  return "Couldn't load REBOT's memory. Is the REBOT backend running?";
}

export function MemoryDashboard() {
  const { sessionId, memoryVersion, clearTranscript, busy } = useRebotSession();
  const { refreshStoreState, clearPreview } = useRebotStore();
  const { refreshStreaks } = useRebotStreaks();
  const titleId = useId();
  const editLabelId = useId();

  const [refreshCount, setRefreshCount] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [editing, setEditing] = useState<{ id: string; draft: string; error: string | null } | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [notice, setNotice] = useState("");
  /** The row just saved, which shows a Mint tick for 1.2 s. */
  const [savedId, setSavedId] = useState<string | null>(null);
  useEffect(() => {
    if (!savedId) return;
    const timer = setTimeout(() => setSavedId(null), 1200);
    return () => clearTimeout(timer);
  }, [savedId]);
  /**
   * Where keyboard focus goes after the next render: a row's Edit button once
   * its editor closes, or the heading once the focused row (or all) is gone.
   */
  const refocusRef = useRef<string | null>(null);
  const editButtonsRef = useRef(new Map<string, HTMLButtonElement>());
  const headingRef = useRef<HTMLHeadingElement>(null);

  const requestKey = `${sessionId}:${memoryVersion}:${refreshCount}`;
  const loading = loaded?.key !== requestKey;
  const loadingRef = useRef(loading);
  useEffect(() => {
    loadingRef.current = loading;
  }, [loading]);
  /**
   * After a change, a load already in flight may hold data from before it.
   * Restart that load so it can't bring back what was just edited or deleted.
   */
  const reloadIfLoading = () => {
    if (loadingRef.current) setRefreshCount((n) => n + 1);
  };

  useEffect(() => {
    const controller = new AbortController();
    listMemories(sessionId, controller.signal).then(
      (response) => {
        // A newer load replaced this one; its result would be out of date.
        if (controller.signal.aborted) return;
        setLoaded({
          key: requestKey,
          memories: response.memories ?? [],
          personality: response.personality_state ?? null,
          error: null,
        });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        // Keep showing what we had; just report the failure.
        setLoaded((previous) => ({
          key: requestKey,
          memories: previous?.memories ?? [],
          personality: previous?.personality ?? null,
          error: loadError(error),
        }));
      },
    );
    return () => controller.abort();
  }, [requestKey, sessionId]);

  useEffect(() => {
    const target = refocusRef.current;
    if (!target) return;
    refocusRef.current = null;
    (target === HEADING ? headingRef.current : editButtonsRef.current.get(target))?.focus();
  });

  const memories = loaded?.memories ?? [];
  const personality = loaded?.personality ?? null;
  // A refresh may remove the memory being edited; then the editor just closes.
  const editingFact = editing ? memories.find((m) => m.id === editing.id) : undefined;

  const replaceMemories = (update: (all: MemoryFact[]) => MemoryFact[]) =>
    setLoaded((previous) => (previous ? { ...previous, memories: update(previous.memories) } : previous));

  function startEdit(fact: MemoryFact) {
    if (pendingId === fact.id) return;
    setEditing({ id: fact.id, draft: fact.value, error: null });
    setNotice("");
  }

  function closeEdit(id: string) {
    refocusRef.current = id;
    setEditing(null);
  }

  async function saveEdit() {
    if (!editing || !editingFact) return;
    if (pendingId) {
      setEditing({ ...editing, error: "Wait a moment: REBOT is still saving another change." });
      return;
    }
    const value = editing.draft.trim();
    if (!value) {
      setEditing({ ...editing, error: "A memory can't be empty. Delete it instead." });
      return;
    }
    if (value === editingFact.value) {
      closeEdit(editing.id);
      return;
    }
    setPendingId(editing.id);
    try {
      const { memory } = await updateMemory(editing.id, { value });
      replaceMemories((all) => all.map((m) => (m.id === memory.id ? memory : m)));
      reloadIfLoading();
      setNotice(`Updated ${humanizeKey(memory.key)}.`);
      setSavedId(memory.id);
      closeEdit(editing.id);
    } catch (error) {
      setEditing((current) =>
        current && current.id === editing.id
          ? {
              ...current,
              error:
                error instanceof ApiError && error.status === 404
                  ? "This memory no longer exists."
                  : "Couldn't save. Please try again.",
            }
          : current,
      );
    } finally {
      setPendingId(null);
    }
  }

  function onEditKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void saveEdit();
    } else if (event.key === "Escape" && editing) {
      event.preventDefault();
      closeEdit(editing.id);
    }
  }

  async function remove(fact: MemoryFact) {
    if (pendingId) return;
    setPendingId(fact.id);
    try {
      await deleteMemory(fact.id);
      replaceMemories((all) => all.filter((m) => m.id !== fact.id));
      reloadIfLoading();
      refocusRef.current = HEADING;
      setNotice(`Forgot ${humanizeKey(fact.key)}.`);
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) {
        // Already gone: drop it here too.
        replaceMemories((all) => all.filter((m) => m.id !== fact.id));
        refocusRef.current = HEADING;
        setNotice(`Forgot ${humanizeKey(fact.key)}.`);
      } else {
        setNotice(`Couldn't delete ${humanizeKey(fact.key)}. Please try again.`);
      }
    } finally {
      setPendingId(null);
    }
  }

  async function resetAll() {
    if (resetting) return;
    if (busy !== null) {
      // The server saves a reply when it finishes, which would land after the
      // reset and bring that exchange back on the next reload.
      setNotice("REBOT is still replying. Reset All once the reply has finished.");
      setConfirmReset(false);
      return;
    }
    setResetting(true);
    try {
      const { deleted_count } = await resetMemories(sessionId);
      replaceMemories(() => []);
      // Reset also clears the personality meters on the server: reload them now
      // (this also restarts a load that was in flight with old data).
      setRefreshCount((n) => n + 1);
      // The stored chat history is gone too, so the transcript starts empty.
      clearTranscript();
      // So are the coins, wardrobe and streak: REBOT takes off what she was wearing.
      clearPreview();
      void refreshStoreState();
      void refreshStreaks();
      setEditing(null);
      refocusRef.current = HEADING;
      setNotice(`Cleared ${deleted_count} memor${deleted_count === 1 ? "y" : "ies"}. REBOT is starting fresh.`);
    } catch {
      setNotice("Couldn't reset memories. Please try again.");
    } finally {
      setResetting(false);
      setConfirmReset(false);
    }
  }

  const grouped = MEMORY_CATEGORIES.map((category) => ({
    category,
    facts: memories.filter((m) => m.category === category),
  })).filter((group) => group.facts.length > 0);
  // Anything with a category this UI doesn't know yet still shows up.
  const other = memories.filter((m) => !(MEMORY_CATEGORIES as readonly string[]).includes(m.category));

  const firstLoad = loading && !loaded;
  const empty = !firstLoad && !loaded?.error && memories.length === 0;

  const meters = (
    <section
      aria-label="REBOT's mood and personality"
      data-testid="personality-meters"
      className="flex flex-col gap-4"
    >
      <h3 className="border-b border-tb-cloud-floor pb-3 text-[15px] font-medium text-tb-muted">
        REBOT&apos;s mood right now:{" "}
        <span className="capitalize text-tb-ink" data-testid="personality-mood">
          {personality?.mood ?? "unknown"}
        </span>
      </h3>
      {METERS.map(({ key, label, bar }) => {
        const value = clampMeter(personality?.[key] ?? 0);
        return (
          <div key={key} className="grid grid-cols-[6.5rem_1fr_2rem] items-center gap-3">
            <span id={`${titleId}-${key}`} className="text-[16.5px] font-medium text-tb-ink">
              {label}
            </span>
            <div
              role="meter"
              aria-labelledby={`${titleId}-${key}`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={value}
              data-testid={`meter-${key}`}
              className="h-3 overflow-hidden rounded-full bg-tb-cloud"
            >
              <div
                className={`h-full rounded-full ${bar} transition-[width] duration-700 ease-out motion-reduce:transition-none`}
                style={{ width: `${value}%` }}
              />
            </div>
            <span aria-hidden="true" className="text-right text-[15px] tabular-nums text-tb-muted">
              {value}
            </span>
          </div>
        );
      })}
      <p className="text-[15px] leading-relaxed text-tb-muted">
        Mood rises when you finish sprints and dips if you skip days. It changes how REBOT talks, never what it
        teaches.
      </p>
    </section>
  );

  return (
    <section aria-labelledby={titleId} data-testid="memory-dashboard" className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id={titleId} ref={headingRef} tabIndex={-1} className="text-[17px] text-tb-muted focus:outline-none">
          What REBOT remembers about you
        </h2>
        <button
          type="button"
          onClick={() => setRefreshCount((n) => n + 1)}
          aria-busy={loading}
          data-testid="memory-refresh"
          className={`${SMALL_BUTTON} bg-tb-cloud text-tb-ink hover:bg-tb-cloud-floor ${FOCUS_RING}`}
        >
          {loading ? "Refreshing…" : "Refresh"}
        </button>
      </div>

      <div className="grid gap-12 xl:grid-cols-[minmax(0,1fr)_300px]">
        <div className="flex min-w-0 flex-col gap-6">
          {loaded?.error && (
            <div
              role="alert"
              data-testid="memory-error"
              className="flex flex-wrap items-center gap-3 rounded-[16px] bg-tb-sunflower-tint p-4 text-[15px] text-tb-ink"
            >
              <span>{loaded.error}</span>
              <button
                type="button"
                onClick={() => setRefreshCount((n) => n + 1)}
                className={`${SMALL_BUTTON} bg-white text-tb-ink ${FOCUS_RING}`}
              >
                Try again
              </button>
            </div>
          )}

          {firstLoad && <p className="text-[16.5px] text-tb-muted">Loading REBOT&apos;s memory…</p>}

          {empty && (
            <div data-testid="memory-empty" className="flex flex-col gap-2 rounded-[16px] bg-tb-cloud p-6">
              <p className="text-[17px] font-medium text-tb-ink">REBOT doesn&apos;t remember anything yet</p>
              <p className="max-w-md text-[15px] text-tb-muted">
                Tell REBOT your name and what you&apos;re studying in Chat, finish a focus sprint, or play Simon Says.
                New memories show up here right away.
              </p>
            </div>
          )}

          {memories.length > 0 && (
            <div
              aria-hidden="true"
              className="grid grid-cols-[minmax(7rem,1fr)_minmax(0,1.4fr)_5rem_9rem] gap-4 border-b border-tb-cloud-floor pb-3 text-[15px] font-medium text-tb-muted max-md:hidden"
            >
              <span>Fact</span>
              <span>Value</span>
              <span>Learned</span>
              <span />
            </div>
          )}

          {[...grouped, ...(other.length ? [{ category: null, facts: other }] : [])].map(({ category, facts }) => (
            <section
              key={category ?? "other"}
              aria-label={category ? CATEGORY_LABELS[category] : "Other"}
              data-testid={`memory-group-${category ?? "other"}`}
              className="flex flex-col"
            >
              <h3 className="text-[13px] font-medium text-tb-muted">{category ? CATEGORY_LABELS[category] : "Other"}</h3>
              <ul className="flex flex-col divide-y divide-tb-cloud-floor">
                {facts.map((fact) => {
                  const isEditing = editingFact?.id === fact.id && editing;
                  const busy = pendingId === fact.id;
                  return (
                    <li
                      key={fact.id}
                      data-testid={`memory-${fact.key}`}
                      className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 py-4 md:grid-cols-[minmax(7rem,1fr)_minmax(0,1.4fr)_5rem_9rem] md:gap-y-2"
                    >
                      <span className="text-[16.5px] text-tb-ink max-md:text-[13px] max-md:text-tb-muted" id={`${editLabelId}-${fact.id}`}>
                        {humanizeKey(fact.key)}
                      </span>

                      {isEditing ? (
                        <div className="flex flex-col gap-1.5 max-md:col-start-1 max-md:row-start-2">
                          <input
                            type="text"
                            value={editing.draft}
                            autoFocus
                            aria-labelledby={`${editLabelId}-${fact.id}`}
                            aria-invalid={editing.error ? true : undefined}
                            onChange={(event) => setEditing({ ...editing, draft: event.target.value, error: null })}
                            onKeyDown={onEditKeyDown}
                            data-testid={`memory-edit-input-${fact.key}`}
                            className="min-w-0 rounded-[14px] bg-white px-4 py-2.5 text-[16.5px] text-tb-ink outline-2 outline-tb-cobalt"
                          />
                          {editing.error && (
                            <p role="alert" className="text-[13px] text-tb-ink">
                              {editing.error}
                            </p>
                          )}
                        </div>
                      ) : (
                        <p className="flex items-center gap-2 break-words text-[16.5px] text-tb-ink max-md:col-start-1 max-md:row-start-2">
                          <span className="min-w-0 motion-safe:animate-[fade-in_300ms_ease-out]" key={fact.value}>
                            {fact.value}
                          </span>
                          {savedId === fact.id && (
                            <span
                              role="img"
                              aria-label="Saved"
                              className="grid size-5 shrink-0 place-items-center rounded-full bg-tb-mint text-[11px] font-bold"
                            >
                              ✓
                            </span>
                          )}
                        </p>
                      )}

                      <span className="text-[15px] text-tb-muted max-md:hidden">{learnedLabel(fact.updated_at)}</span>

                      <div className="flex justify-end gap-1 max-md:col-start-2 max-md:row-span-2 max-md:row-start-1">
                        {isEditing ? (
                          <>
                            <button
                              type="button"
                              onClick={() => void saveEdit()}
                              aria-disabled={busy || undefined}
                              data-testid={`memory-save-${fact.key}`}
                              className={`${SMALL_BUTTON} text-tb-cobalt ${FOCUS_RING}`}
                            >
                              {busy ? "Saving…" : "Save"}
                            </button>
                            <button
                              type="button"
                              onClick={() => closeEdit(fact.id)}
                              className={`${SMALL_BUTTON} text-tb-ink ${FOCUS_RING}`}
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              ref={(node) => {
                                if (node) editButtonsRef.current.set(fact.id, node);
                                else editButtonsRef.current.delete(fact.id);
                              }}
                              onClick={() => startEdit(fact)}
                              aria-label={`Edit ${humanizeKey(fact.key)}`}
                              aria-disabled={busy || undefined}
                              className={`${SMALL_BUTTON} text-tb-ink hover:bg-tb-cloud ${FOCUS_RING}`}
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => void remove(fact)}
                              aria-label={`Delete ${humanizeKey(fact.key)}`}
                              aria-disabled={busy || undefined}
                              data-testid={`memory-delete-${fact.key}`}
                              className={`${SMALL_BUTTON} text-tb-ink hover:bg-tb-tomato-tint ${FOCUS_RING}`}
                            >
                              Delete
                            </button>
                          </>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}

          {memories.length > 0 && (
            <div className="flex flex-wrap items-center gap-3 pt-2 text-[16.5px]">
              {confirmReset ? (
                <>
                  <span className="text-tb-ink">
                    Reset everything REBOT knows? This also clears your coins, wardrobe, streak and chat history.
                  </span>
                  <button
                    type="button"
                    onClick={() => void resetAll()}
                    aria-disabled={resetting || undefined}
                    data-testid="memory-reset-confirm"
                    className={`${SMALL_BUTTON} bg-tb-tomato text-tb-ink ${FOCUS_RING}`}
                  >
                    {resetting ? "Resetting…" : "Yes, reset everything"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmReset(false)}
                    data-testid="memory-reset-cancel"
                    className={`${SMALL_BUTTON} bg-tb-cloud text-tb-ink ${FOCUS_RING}`}
                  >
                    Cancel
                  </button>
                </>
              ) : (
                <p className="text-tb-muted">
                  REBOT only remembers what you tell it.{" "}
                  <button
                    type="button"
                    onClick={() => setConfirmReset(true)}
                    data-testid="memory-reset"
                    className={`rounded font-medium text-tb-ink underline underline-offset-4 ${FOCUS_RING}`}
                  >
                    Forget everything
                  </button>
                </p>
              )}
            </div>
          )}

          <p role="status" data-testid="memory-status" className="min-h-5 text-[15px] text-tb-muted">
            {notice}
          </p>
        </div>

        <aside className="xl:pt-1">{meters}</aside>
      </div>
    </section>
  );
}

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "12 Dec" from an ISO timestamp, or "" if it doesn't parse. */
export function learnedLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getDate()} ${SHORT_MONTHS[date.getMonth()]}`;
}
