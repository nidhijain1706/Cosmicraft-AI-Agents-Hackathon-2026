"use client";

/**
 * Memory Dashboard (PRD FR-17, AC-5): what REVA remembers and how REVA feels.
 *
 * - Loads `GET /v1/memory` and reloads whenever the session reports a memory
 *   change (chat extractions, focus sprints, Simon Says), so it stays live.
 * - Mood plus Energy, Playfulness and Warmth meters.
 * - Memories grouped by category, each with inline Edit and Delete.
 * - Reset All asks for confirmation first, then shows the empty state.
 */

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

import { useRevaSession, useRevaStore, useRevaStreaks } from "@/components/RevaSession";
import { ApiError, deleteMemory, listMemories, resetMemories, updateMemory } from "@/lib/api";
import { MEMORY_CATEGORIES, type MemoryCategory, type MemoryFact, type PersonalityState } from "@/types/reva";

export const CATEGORY_LABELS: Readonly<Record<MemoryCategory, string>> = {
  profile: "About you",
  subject: "Subjects",
  preference: "Preferences",
  game_result: "Games",
  focus_stat: "Focus",
  goal: "Goals",
};

const METERS = [
  { key: "energy", label: "Energy", bar: "bg-amber-400" },
  { key: "playfulness", label: "Playfulness", bar: "bg-fuchsia-400" },
  { key: "warmth", label: "Warmth", bar: "bg-emerald-400" },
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

const FOCUS_RING = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400";
const SMALL_BUTTON =
  "rounded-md border px-2 py-1 text-xs font-medium transition-colors aria-disabled:cursor-not-allowed aria-disabled:opacity-50";

interface Loaded {
  /** Which request this result belongs to. */
  key: string;
  memories: MemoryFact[];
  personality: PersonalityState | null;
  error: string | null;
}

function loadError(error: unknown): string {
  if (error instanceof ApiError && error.status > 0) {
    return `Couldn't load REVA's memory (HTTP ${error.status}).`;
  }
  return "Couldn't load REVA's memory. Is the REVA backend running?";
}

export function MemoryDashboard() {
  const { sessionId, memoryVersion, clearTranscript, busy } = useRevaSession();
  const { refreshStoreState, clearPreview } = useRevaStore();
  const { refreshStreaks } = useRevaStreaks();
  const titleId = useId();
  const editLabelId = useId();

  const [refreshCount, setRefreshCount] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [editing, setEditing] = useState<{ id: string; draft: string; error: string | null } | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [notice, setNotice] = useState("");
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
      setEditing({ ...editing, error: "Wait a moment: REVA is still saving another change." });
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
      setNotice("REVA is still replying. Reset All once the reply has finished.");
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
      // So are the coins, wardrobe and streak: REVA takes off what she was wearing.
      clearPreview();
      void refreshStoreState();
      void refreshStreaks();
      setEditing(null);
      refocusRef.current = HEADING;
      setNotice(`Cleared ${deleted_count} memor${deleted_count === 1 ? "y" : "ies"}. REVA is starting fresh.`);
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

  return (
    <section aria-labelledby={titleId} data-testid="memory-dashboard" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id={titleId} ref={headingRef} tabIndex={-1} className="text-base font-semibold text-slate-100 focus:outline-none">
            Memory Dashboard
          </h2>
          <p className="text-sm text-slate-400">Everything REVA remembers about you lives here. Edit or delete anything.</p>
        </div>
        <button
          type="button"
          onClick={() => setRefreshCount((n) => n + 1)}
          aria-busy={loading}
          data-testid="memory-refresh"
          className={`${SMALL_BUTTON} border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700 ${FOCUS_RING}`}
        >
          {loading ? "Refreshing…" : "Refresh"}
        </button>
      </div>

      <section
        aria-label="REVA's mood and personality"
        data-testid="personality-meters"
        className="flex flex-col gap-3 rounded-2xl border border-slate-800 bg-slate-900/60 p-4"
      >
        <p className="text-sm text-slate-300">
          REVA&apos;s mood:{" "}
          <span className="font-semibold capitalize text-slate-50" data-testid="personality-mood">
            {personality?.mood ?? "unknown"}
          </span>
        </p>
        {METERS.map(({ key, label, bar }) => {
          const value = clampMeter(personality?.[key] ?? 0);
          return (
            <div key={key} className="flex items-center gap-3">
              <span id={`${titleId}-${key}`} className="w-24 shrink-0 text-sm text-slate-300">
                {label}
              </span>
              <div
                role="meter"
                aria-labelledby={`${titleId}-${key}`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={value}
                data-testid={`meter-${key}`}
                className="h-2 flex-1 overflow-hidden rounded-full bg-slate-800"
              >
                <div className={`h-full rounded-full ${bar} transition-[width] duration-500`} style={{ width: `${value}%` }} />
              </div>
              <span aria-hidden="true" className="w-8 text-right font-mono text-xs tabular-nums text-slate-400">
                {value}
              </span>
            </div>
          );
        })}
      </section>

      {loaded?.error && (
        <div role="alert" data-testid="memory-error" className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-400/40 bg-amber-400/10 p-3 text-sm text-amber-100">
          <span>{loaded.error}</span>
          <button
            type="button"
            onClick={() => setRefreshCount((n) => n + 1)}
            className={`${SMALL_BUTTON} border-amber-300/50 text-amber-100 hover:bg-amber-400/20 ${FOCUS_RING}`}
          >
            Try again
          </button>
        </div>
      )}

      {firstLoad && <p className="text-sm text-slate-400">Loading REVA&apos;s memory…</p>}

      {empty && (
        <div
          data-testid="memory-empty"
          className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-slate-700 p-6 text-center"
        >
          <p className="text-base font-semibold text-slate-100">REVA doesn&apos;t remember anything yet</p>
          <p className="max-w-sm text-sm text-slate-400">
            Tell REVA your name and what you&apos;re studying in Chat, finish a focus sprint, or play Simon Says. New
            memories show up here right away.
          </p>
        </div>
      )}

      {[...grouped, ...(other.length ? [{ category: null, facts: other }] : [])].map(({ category, facts }) => (
        <section
          key={category ?? "other"}
          aria-label={category ? CATEGORY_LABELS[category] : "Other"}
          data-testid={`memory-group-${category ?? "other"}`}
          className="flex flex-col gap-2"
        >
          <h3 className="text-xs uppercase tracking-wide text-slate-400">{category ? CATEGORY_LABELS[category] : "Other"}</h3>
          <ul className="flex flex-col gap-2">
            {facts.map((fact) => {
              const isEditing = editingFact?.id === fact.id && editing;
              const busy = pendingId === fact.id;
              return (
                <li
                  key={fact.id}
                  data-testid={`memory-${fact.key}`}
                  className="flex flex-col gap-2 rounded-xl border border-slate-800 bg-slate-900 px-3 py-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-medium uppercase tracking-wide text-slate-400" id={`${editLabelId}-${fact.id}`}>
                      {humanizeKey(fact.key)}
                    </span>
                    {!isEditing && (
                      <div className="flex gap-2">
                        <button
                          type="button"
                          ref={(node) => {
                            if (node) editButtonsRef.current.set(fact.id, node);
                            else editButtonsRef.current.delete(fact.id);
                          }}
                          onClick={() => startEdit(fact)}
                          aria-label={`Edit ${humanizeKey(fact.key)}`}
                          aria-disabled={busy || undefined}
                          className={`${SMALL_BUTTON} border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700 ${FOCUS_RING}`}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => void remove(fact)}
                          aria-label={`Delete ${humanizeKey(fact.key)}`}
                          aria-disabled={busy || undefined}
                          data-testid={`memory-delete-${fact.key}`}
                          className={`${SMALL_BUTTON} border-rose-400/40 bg-rose-400/10 text-rose-100 hover:bg-rose-400/20 ${FOCUS_RING}`}
                        >
                          Delete
                        </button>
                      </div>
                    )}
                  </div>

                  {isEditing ? (
                    <div className="flex flex-col gap-2">
                      <div className="flex flex-wrap gap-2">
                        <input
                          type="text"
                          value={editing.draft}
                          autoFocus
                          aria-labelledby={`${editLabelId}-${fact.id}`}
                          aria-invalid={editing.error ? true : undefined}
                          onChange={(event) => setEditing({ ...editing, draft: event.target.value, error: null })}
                          onKeyDown={onEditKeyDown}
                          data-testid={`memory-edit-input-${fact.key}`}
                          className={`min-w-0 flex-1 rounded-lg border border-slate-600 bg-slate-950 px-2 py-1 text-sm text-slate-100 ${FOCUS_RING}`}
                        />
                        <button
                          type="button"
                          onClick={() => void saveEdit()}
                          aria-disabled={busy || undefined}
                          data-testid={`memory-save-${fact.key}`}
                          className={`${SMALL_BUTTON} border-emerald-400/50 bg-emerald-400/10 text-emerald-100 hover:bg-emerald-400/20 ${FOCUS_RING}`}
                        >
                          {busy ? "Saving…" : "Save"}
                        </button>
                        <button
                          type="button"
                          onClick={() => closeEdit(fact.id)}
                          className={`${SMALL_BUTTON} border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700 ${FOCUS_RING}`}
                        >
                          Cancel
                        </button>
                      </div>
                      {editing.error && (
                        <p role="alert" className="text-xs text-amber-200">
                          {editing.error}
                        </p>
                      )}
                    </div>
                  ) : (
                    <p className="break-words text-sm text-slate-100">{fact.value}</p>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}

      {memories.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-t border-slate-800 pt-3">
          {confirmReset ? (
            <>
              <span className="text-sm text-slate-200">
                Delete all {memories.length} memories? This can&apos;t be undone.
              </span>
              <button
                type="button"
                onClick={() => void resetAll()}
                aria-disabled={resetting || undefined}
                data-testid="memory-reset-confirm"
                className={`${SMALL_BUTTON} border-rose-400/60 bg-rose-500/20 text-rose-100 hover:bg-rose-500/30 ${FOCUS_RING}`}
              >
                {resetting ? "Resetting…" : "Yes, reset all"}
              </button>
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                data-testid="memory-reset-cancel"
                className={`${SMALL_BUTTON} border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700 ${FOCUS_RING}`}
              >
                Cancel
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmReset(true)}
              data-testid="memory-reset"
              className={`${SMALL_BUTTON} border-rose-400/40 bg-transparent text-rose-200 hover:bg-rose-400/10 ${FOCUS_RING}`}
            >
              Reset all memories
            </button>
          )}
        </div>
      )}

      <p role="status" data-testid="memory-status" className="min-h-5 text-sm text-slate-300">
        {notice}
      </p>
    </section>
  );
}
