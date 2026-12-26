"use client";

/**
 * A REBOT you can turn round, to see a wearable from every side (the Wardrobe
 * preview). Drag sideways (mouse, pen or finger), use the turn buttons, or
 * focus REBOT and press the arrow keys; Home (or Front) faces it forward again.
 *
 * Screen readers get it as a slider: "REBOT's angle", read as the side that
 * faces you. Only the 3D REBOT turns, so on the flat SVG fallback (no WebGL)
 * the controls are hidden.
 */

import { useCallback, useRef, useState, type PointerEvent, type ReactNode } from "react";

import { RebotAvatar, type AvatarRenderer, type RebotAvatarProps } from "@/components/rebot3d/RebotAvatar";

/** Degrees per pixel of drag: a drag across ~600px turns REBOT all the way round. */
const DEGREES_PER_PIXEL = 0.6;
/** One arrow key press or button click. */
export const TURN_STEP_DEG = 45;

const FOCUS_RING = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tb-cobalt";

/** The angle as 0-359 degrees. */
export function normalizeYaw(deg: number): number {
  return ((Math.round(deg) % 360) + 360) % 360;
}

/** Which side of REBOT faces the viewer at this angle. */
export function describeYaw(deg: number): string {
  const a = normalizeYaw(deg);
  if (a < 23 || a >= 338) return "Front";
  if (a < 68) return "Front left";
  if (a < 113) return "Left side";
  if (a < 158) return "Back left";
  if (a < 203) return "Back";
  if (a < 248) return "Back right";
  if (a < 293) return "Right side";
  return "Front right";
}

export function TurnableRebot({
  className = "",
  avatarClassName = "",
  turnTestId = "turnable-rebot",
  ...avatar
}: Omit<RebotAvatarProps, "yawDeg" | "onRendererChange" | "className"> & {
  /** Classes for the box around REBOT and its controls. */
  className?: string;
  /** Classes for REBOT itself (e.g. padding). */
  avatarClassName?: string;
  /** Test id prefix for the turn controls; `testId` still names REBOT. */
  turnTestId?: string;
}) {
  // The angle keeps counting past 360 so easing never spins the long way round.
  const [yaw, setYaw] = useState(0);
  const [renderer, setRenderer] = useState<AvatarRenderer>("pending");
  const drag = useRef<{ pointerId: number; x: number; yaw: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const turnable = renderer === "3d";

  const onRendererChange = useCallback((next: AvatarRenderer) => setRenderer(next), []);

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (!turnable || (event.pointerType === "mouse" && event.button !== 0)) return;
    drag.current = { pointerId: event.pointerId, x: event.clientX, yaw };
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setDragging(true);
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    setYaw(current.yaw + (event.clientX - current.x) * DEGREES_PER_PIXEL);
  }

  function endDrag(event: PointerEvent<HTMLDivElement>) {
    if (drag.current?.pointerId !== event.pointerId) return;
    drag.current = null;
    setDragging(false);
  }

  const turnBy = (deg: number) => setYaw((value) => value + deg);
  /** Back to the front, the short way round. */
  const faceFront = () => setYaw((value) => Math.round(value / 360) * 360);

  return (
    <div className={`relative flex min-h-0 flex-col ${className}`} data-testid={turnTestId}>
      <div
        role={turnable ? "slider" : undefined}
        tabIndex={turnable ? 0 : undefined}
        aria-label={turnable ? "REBOT's angle. Drag sideways or use the arrow keys to turn REBOT" : undefined}
        aria-valuemin={turnable ? 0 : undefined}
        aria-valuemax={turnable ? 359 : undefined}
        aria-valuenow={turnable ? normalizeYaw(yaw) : undefined}
        aria-valuetext={turnable ? `${describeYaw(yaw)} (${normalizeYaw(yaw)}°)` : undefined}
        data-testid={`${turnTestId}-turn`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onKeyDown={(event) => {
          if (!turnable) return;
          if (event.key === "ArrowLeft" || event.key === "ArrowDown") turnBy(-TURN_STEP_DEG);
          else if (event.key === "ArrowRight" || event.key === "ArrowUp") turnBy(TURN_STEP_DEG);
          else if (event.key === "Home") faceFront();
          else return;
          event.preventDefault();
        }}
        className={[
          // pan-y: a sideways drag turns REBOT, an up-down swipe still scrolls the page.
          "flex min-h-0 flex-1 touch-pan-y select-none rounded-[20px]",
          turnable ? (dragging ? "cursor-grabbing" : "cursor-grab") : "",
          FOCUS_RING,
        ].join(" ")}
      >
        <RebotAvatar {...avatar} yawDeg={yaw} onRendererChange={onRendererChange} className={`min-h-0 flex-1 ${avatarClassName}`} />
      </div>

      {turnable && (
        <div className="flex items-center justify-center gap-2 pb-1" data-testid={`${turnTestId}-controls`}>
          <TurnButton label="Turn REBOT left" onClick={() => turnBy(-TURN_STEP_DEG)} testId={`${turnTestId}-left`}>
            <path d="M9 5 4 10l5 5M4 10h8a4 4 0 0 1 0 8" />
          </TurnButton>
          <button
            type="button"
            onClick={faceFront}
            data-testid={`${turnTestId}-front`}
            className={`min-w-28 rounded-full bg-tb-cloud px-4 py-2 text-[14px] font-medium text-tb-ink hover:bg-tb-cloud-floor ${FOCUS_RING}`}
          >
            {/* Says which side shows; the button faces REBOT forward again. */}
            <span aria-hidden="true">{describeYaw(yaw)}</span>
            <span className="sr-only">Face REBOT forward</span>
          </button>
          <TurnButton label="Turn REBOT right" onClick={() => turnBy(TURN_STEP_DEG)} testId={`${turnTestId}-right`}>
            <path d="M11 5l5 5-5 5M16 10H8a4 4 0 0 0 0 8" />
          </TurnButton>
        </div>
      )}
      {turnable && (
        <p className="pb-2 text-center text-[13px] text-tb-muted" aria-hidden="true">
          Drag REBOT to see it from every side
        </p>
      )}
    </div>
  );
}

function TurnButton({
  label,
  onClick,
  testId,
  children,
}: {
  label: string;
  onClick: () => void;
  testId: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      data-testid={testId}
      className={`grid size-10 place-items-center rounded-full bg-tb-cloud text-tb-ink hover:bg-tb-cloud-floor ${FOCUS_RING}`}
    >
      <svg aria-hidden="true" viewBox="0 0 20 20" className="size-5" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">
        {children}
      </svg>
    </button>
  );
}
