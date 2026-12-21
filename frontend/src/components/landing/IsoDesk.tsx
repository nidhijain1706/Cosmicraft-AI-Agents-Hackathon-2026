/**
 * The Desk Diorama as a flat isometric SVG still: the same world as the 3D
 * scene (`world.ts`), drawn with 3 flat tones per solid and a thin Ink Navy
 * outline. Server-rendered, so the landing page reads without WebGL or
 * JavaScript; the 3D canvas replaces it when it can run.
 *
 * `scene` picks the camera (an SVG viewBox) and the scene's details: the
 * notebook's facts, the timer reading, the Studio verdict, the open drawer.
 */

import type { ReactNode } from "react";

import {
  COS30,
  DESK,
  DESK_LABELS,
  DESK_TONES as T,
  DESKTOP_VIEW,
  MOBILE_VIEW,
  SCENES,
  TOMATO_SPOT,
  SOLIDS,
  drawer,
  project,
  viewBoxFor,
  type SceneId,
  type Solid,
} from "./world";

const pt = (x: number, y: number, z = 0) => project(x, y, z).map((n) => n.toFixed(3)).join(",");

function SolidShape({ solid }: { solid: Solid }) {
  const { x, y, z, w, d, h, tones } = solid;
  const top = z + h;
  const edge = { stroke: T.ink, strokeWidth: 1.4, strokeLinejoin: "round" as const, vectorEffect: "non-scaling-stroke" as const };
  return (
    <g data-solid={solid.id}>
      <polygon points={`${pt(x, y + d, top)} ${pt(x + w, y + d, top)} ${pt(x + w, y + d, z)} ${pt(x, y + d, z)}`} fill={tones.left} {...edge} />
      <polygon points={`${pt(x + w, y, top)} ${pt(x + w, y + d, top)} ${pt(x + w, y + d, z)} ${pt(x + w, y, z)}`} fill={tones.right} {...edge} />
      <polygon points={`${pt(x, y, top)} ${pt(x + w, y, top)} ${pt(x + w, y + d, top)} ${pt(x, y + d, top)}`} fill={tones.top} {...edge} />
    </g>
  );
}

/** Text lying on the desk top (or any top face), reading towards the lower right. */
function TopText({ x, y, z = 0, size, children, weight = 500, fill = T.ink, italic = false }: {
  x: number;
  y: number;
  z?: number;
  size: number;
  children: ReactNode;
  weight?: number;
  fill?: string;
  italic?: boolean;
}) {
  const [sx, sy] = project(x, y, z);
  return (
    <text
      transform={`matrix(${COS30} 0.5 ${-COS30} 0.5 ${sx} ${sy})`}
      fontSize={size}
      fontWeight={weight}
      fill={fill}
      fontStyle={italic ? "italic" : undefined}
      className="font-display"
    >
      {children}
    </text>
  );
}

/** Text on an upright face that looks to the lower left (a `y` plane), reading towards the lower right. */
function LeftFaceText({ x, y, z, size, children, weight = 500, fill = T.ink }: {
  x: number;
  y: number;
  z: number;
  size: number;
  children: ReactNode;
  weight?: number;
  fill?: string;
}) {
  const [sx, sy] = project(x, y, z);
  return (
    <text transform={`matrix(${COS30} 0.5 0 1 ${sx} ${sy})`} fontSize={size} fontWeight={weight} fill={fill} className="font-display">
      {children}
    </text>
  );
}

/** Text on an upright face that looks to the lower right (an `x` plane), reading towards the upper right. */
function RightFaceText({ x, y, z, size, children, weight = 500, fill = T.ink }: {
  x: number;
  y: number;
  z: number;
  size: number;
  children: ReactNode;
  weight?: number;
  fill?: string;
}) {
  const [sx, sy] = project(x, y, z);
  return (
    <text transform={`matrix(${COS30} -0.5 0 1 ${sx} ${sy})`} fontSize={size} fontWeight={weight} fill={fill} className="font-display">
      {children}
    </text>
  );
}

function Coin({ x, y, z = 0 }: { x: number; y: number; z?: number }) {
  const [sx, sy] = project(x, y, z);
  return (
    <g>
      <ellipse cx={sx} cy={sy + 0.12} rx={0.62} ry={0.36} fill="#e0b400" />
      <ellipse cx={sx} cy={sy} rx={0.62} ry={0.36} fill={T.coin} />
      <ellipse cx={sx} cy={sy} rx={0.36} ry={0.2} fill="#ffe36b" />
    </g>
  );
}

function Notebook({ facts }: { facts: boolean }) {
  const lines = (x0: number) =>
    [2.1, 2.6, 3.1, 3.6, 4.1].map((y) => (
      <polyline key={`${x0}-${y}`} points={`${pt(x0 + 0.3, y, 0.33)} ${pt(x0 + 2.1, y, 0.33)}`} stroke="#c8d6f5" strokeWidth={0.09} />
    ));
  return (
    <g>
      <polyline points={`${pt(6.5, 1.4, 0.33)} ${pt(6.5, 4.6, 0.33)}`} stroke={T.ink} strokeWidth={0.05} />
      {facts ? (
        <g>
          <TopText x={4.35} y={2.15} z={0.33} size={0.5} weight={600}>Aarav</TopText>
          <TopText x={4.35} y={2.75} z={0.33} size={0.22} fill={T.pencil}>Studying</TopText>
          <TopText x={4.35} y={3.15} z={0.33} size={0.3} weight={600}>Linear Algebra</TopText>
          <TopText x={4.35} y={3.7} z={0.33} size={0.22} fill={T.pencil}>Exam</TopText>
          <TopText x={4.35} y={4.1} z={0.33} size={0.3} weight={600}>Friday</TopText>
          <polygon points={`${pt(6.75, 2.55, 0.33)} ${pt(8.9, 2.55, 0.33)} ${pt(8.9, 2.95, 0.33)} ${pt(6.75, 2.95, 0.33)}`} fill={T.highlighter} />
          <TopText x={6.8} y={2.15} z={0.33} size={0.22} fill={T.pencil}>Weak spot</TopText>
          <TopText x={6.8} y={2.88} z={0.33} size={0.38} weight={600}>Eigenvalues</TopText>
          <TopText x={6.8} y={3.4} z={0.33} size={0.22} fill={T.pencil}>Simon high score</TopText>
          <TopText x={6.8} y={3.75} z={0.33} size={0.3} weight={600}>5</TopText>
          <TopText x={6.8} y={4.1} z={0.33} size={0.22} fill={T.pencil}>Likes</TopText>
          <TopText x={6.8} y={4.45} z={0.33} size={0.3} weight={600}>hints first</TopText>
        </g>
      ) : (
        <g>
          {lines(4)}
          {lines(6.5)}
        </g>
      )}
    </g>
  );
}

function MonitorScreen({ trace }: { trace: boolean }) {
  // The screen is the monitor's lower-left face (y = 0.9), inset from the bezel.
  const y = 0.9;
  const face = (x0: number, x1: number, z0: number, z1: number) =>
    `${pt(x0, y, z1)} ${pt(x1, y, z1)} ${pt(x1, y, z0)} ${pt(x0, y, z0)}`;
  const bar = (x0: number, x1: number, z: number, color: string) => (
    <polyline points={`${pt(x0, y, z)} ${pt(x1, y, z)}`} stroke={color} strokeWidth={0.12} strokeLinecap="round" />
  );
  const dot = (x: number, z: number, color: string) => {
    const [cx, cy] = project(x, y, z);
    return <ellipse cx={cx} cy={cy} rx={0.09} ry={0.12} fill={color} />;
  };
  const tag = (x0: number, z: number, text: string, fill: string, ink: string) => (
    <g>
      <polygon points={face(x0, x0 + 0.62, z - 0.08, z + 0.17)} fill={fill} />
      <LeftFaceText x={x0 + 0.07} y={y} z={z} size={0.15} weight={600} fill={ink}>
        {text}
      </LeftFaceText>
    </g>
  );
  const rows: Array<[string, string, string, string, string, string]> = [
    ["Author", "Draft 1: lights strobe every 120 ms", "draft", T.blue, "#e5ebff", T.blueLip],
    ["Tester", "Flash under 250 ms. Not safe.", "rejected", T.pink, "#ffe4e9", "#b4234a"],
    ["Author", "Draft 2: pulses every 400 ms", "draft", T.blue, "#e5ebff", T.blueLip],
    ["Tester", "Every flash is 250 ms or longer", "passed", T.pink, T.ink, "#ffffff"],
  ];
  return (
    <g>
      <polygon points={face(10.85, 15.55, 1.4, 4.8)} fill={T.top} />
      {trace ? (
        <g>
          <LeftFaceText x={11.05} y={y} z={4.4} size={0.3} weight={600}>&quot;disco strobe party&quot;</LeftFaceText>
          {rows.map(([who, what, verdict, color, tagFill, tagInk], i) => {
            const z = 3.85 - i * 0.48;
            return (
              <g key={i}>
                {dot(11.15, z + 0.07, color)}
                <LeftFaceText x={11.35} y={y} z={z} size={0.17} weight={600}>{who}</LeftFaceText>
                <LeftFaceText x={12.2} y={y} z={z} size={0.16} fill={T.pencil}>{what}</LeftFaceText>
                {tag(14.75, z, verdict, tagFill, tagInk)}
              </g>
            );
          })}
          <polygon points={face(11.05, 12.95, 1.62, 1.95)} fill={T.blue} />
          <LeftFaceText x={11.2} y={y} z={1.72} size={0.16} weight={600} fill="#ffffff">Export BehaviorJSON</LeftFaceText>
          <LeftFaceText x={13.1} y={y} z={1.72} size={0.14} fill={T.pencil}>disco_strobe_party.v2</LeftFaceText>
        </g>
      ) : (
        <g>
          <LeftFaceText x={11.15} y={y} z={4.25} size={0.42}>Studio</LeftFaceText>
          {bar(11.15, 13.4, 3.75, "#c8d6f5")}
          {bar(11.15, 14.4, 3.35, T.pink)}
          {bar(11.15, 12.9, 2.95, T.blue)}
        </g>
      )}
    </g>
  );
}

function Calendar() {
  const y = 7.5;
  return (
    <g>
      <LeftFaceText x={0.95} y={y} z={1.55} size={0.5} weight={600}>3 days</LeftFaceText>
      {[0, 1, 2, 3, 4, 5, 6].map((i) => {
        const [cx, cy] = project(1.1 + i * 0.38, y, 0.95);
        return <circle key={i} cx={cx} cy={cy} r={0.13} fill={i < 3 ? T.blue : "#d5e0f7"} />;
      })}
      <LeftFaceText x={0.95} y={y} z={0.5} size={0.16} fill={T.pencil}>Sunday is rest</LeftFaceText>
    </g>
  );
}

function Tomato() {
  const [px, py] = project(TOMATO_SPOT.x, TOMATO_SPOT.y, 0);
  const [cx, cy] = project(TOMATO_SPOT.x, TOMATO_SPOT.y, 0.95);
  return (
    <g>
      <ellipse cx={px} cy={py} rx={1.55} ry={0.9} fill="none" stroke="#c8d6f5" strokeWidth={0.06} />
      <circle cx={cx} cy={cy} r={1.05} fill={T.pink} stroke={T.ink} strokeWidth={0.06} />
      <path d={`M ${cx - 0.35} ${cy - 0.85} L ${cx} ${cy - 1.3} L ${cx + 0.35} ${cy - 0.85} L ${cx + 0.2} ${cy - 0.7} L ${cx - 0.2} ${cy - 0.7} Z`} fill={T.blue} />
    </g>
  );
}

function Star() {
  const [cx, cy] = project(9.8, 1.4, 2.2);
  const r = 0.75;
  return (
    <g>
      <polygon points={`${cx},${cy - r} ${cx + r},${cy} ${cx},${cy + r * 0.25}`} fill="#ffe96f" />
      <polygon points={`${cx},${cy - r} ${cx - r},${cy} ${cx},${cy + r * 0.25}`} fill={T.highlighter} />
      <polygon points={`${cx - r},${cy} ${cx},${cy + r} ${cx},${cy + r * 0.25}`} fill="#e0bd1d" />
      <polygon points={`${cx + r},${cy} ${cx},${cy + r} ${cx},${cy + r * 0.25}`} fill="#c9a812" />
    </g>
  );
}

function Pencil() {
  const body: Solid = { id: "pencil", x: 5.9, y: 5.25, z: 0, w: 2.3, d: 0.26, h: 0.26, tones: { top: T.blue, left: T.blue, right: T.blueLip } };
  const eraser: Solid = { id: "eraser", x: 8.2, y: 5.25, z: 0, w: 0.4, d: 0.26, h: 0.26, tones: { top: T.pink, left: T.pink, right: "#e88aa1" } };
  return (
    <g>
      <polygon points={`${pt(5.3, 5.38, 0.13)} ${pt(5.9, 5.25, 0.26)} ${pt(5.9, 5.51, 0.26)} ${pt(5.9, 5.51, 0)}`} fill="#ffe0a8" stroke={T.ink} strokeWidth={0.03} />
      <SolidShape solid={body} />
      <SolidShape solid={eraser} />
    </g>
  );
}

/** The check-in note: REVA asks if the sprint's goal got done. */
function CheckInNote() {
  const x = 9.9;
  const y = 6.9;
  const s = 2.2;
  return (
    <g>
      <polygon points={`${pt(x, y + s, 0.12)} ${pt(x + s, y + s, 0.12)} ${pt(x + s, y + s, 0)} ${pt(x, y + s, 0)}`} fill="#e0bd1d" stroke={T.ink} strokeWidth={1.4} vectorEffect="non-scaling-stroke" />
      <polygon points={`${pt(x + s, y, 0.12)} ${pt(x + s, y + s, 0.12)} ${pt(x + s, y + s, 0)} ${pt(x + s, y, 0)}`} fill="#c9a812" stroke={T.ink} strokeWidth={1.4} vectorEffect="non-scaling-stroke" />
      <polygon points={`${pt(x, y, 0.12)} ${pt(x + s, y, 0.12)} ${pt(x + s, y + s, 0.12)} ${pt(x, y + s, 0.12)}`} fill={T.highlighter} stroke={T.ink} strokeWidth={1.4} vectorEffect="non-scaling-stroke" />
      <TopText x={x + 0.3} y={y + 0.5} z={0.12} size={0.18} fill={T.pencil}>REVA asks</TopText>
      <TopText x={x + 0.3} y={y + 0.9} z={0.12} size={0.26} weight={600}>Did you finish</TopText>
      <TopText x={x + 0.3} y={y + 1.25} z={0.12} size={0.26} weight={600}>Eigenvalues?</TopText>
      <polygon points={`${pt(x + 0.3, y + 1.5, 0.12)} ${pt(x + 0.95, y + 1.5, 0.12)} ${pt(x + 0.95, y + 1.82, 0.12)} ${pt(x + 0.3, y + 1.82, 0.12)}`} fill={T.ink} />
      <TopText x={x + 0.45} y={y + 1.75} z={0.12} size={0.18} weight={600} fill="#ffffff">Yes</TopText>
      <TopText x={x + 1.15} y={y + 1.75} z={0.12} size={0.18} fill={T.ink}>Not yet</TopText>
    </g>
  );
}

function Reva({ src, x, y, height }: { src: string; x: number; y: number; height: number }) {
  const [sx, sy] = project(x, y, 0);
  const width = height * (492 / 797);
  return (
    <g>
      <ellipse cx={sx} cy={sy} rx={1.9} ry={1.05} fill={T.left} />
      <image href={src} x={sx - width / 2} y={sy - height + 0.45} width={width} height={height} />
    </g>
  );
}

const SCENE_LABELS: Record<SceneId, string> = {
  hero: "REVA on an isometric study desk with a notebook, a tomato timer, Simon Says pads, a streak calendar, a monitor and a drawer chest",
  memory: "Close-up of REVA's notebook: Aarav, studying Linear Algebra, exam Friday, weak spot Eigenvalues, Simon high score 5, likes hints first",
  focus: "The tomato timer, the streak calendar on 3 days and the four Simon Says pads, with 18:42 left on the clock and a note asking: did you finish Eigenvalues?",
  studio: "The Studio monitor: for \"disco strobe party\" the Author's first draft strobes every 120 ms, the Tester rejects it, and the second draft, pulsing every 400 ms, passes",
  wardrobe: "REVA in a Scholar Beanie and glasses beside the open wardrobe drawer full of coins: 745 coins to spend",
};

export function IsoDesk({ scene, variant = "desktop", className }: { scene: SceneId; variant?: "desktop" | "mobile"; className?: string }) {
  const def = SCENES.find((s) => s.id === scene)!;
  const [w, h] = variant === "desktop" ? DESKTOP_VIEW : MOBILE_VIEW;
  const viewBox = viewBoxFor(variant === "desktop" ? def.camera : def.mobile, w, h).map((n) => n.toFixed(3)).join(" ");
  const shows = (id: string) => !def.hide.includes(id);
  const drawerSolid = drawer(scene === "wardrobe");

  const decorate: Partial<Record<string, ReactNode>> = {
    notebook: <Notebook facts={scene === "memory"} />,
    monitor: <MonitorScreen trace={scene === "studio"} />,
    calendar: <Calendar />,
    chest:
      scene === "wardrobe" ? (
        <g>
          <RightFaceText x={15.8} y={6.2} z={2.2} size={0.85} weight={600}>745</RightFaceText>
          <RightFaceText x={15.8} y={6.2} z={1.6} size={0.3} fill={T.pencil}>coins to spend</RightFaceText>
        </g>
      ) : (
        <Coin x={14.6} y={4.8} z={3.6} />
      ),
    drawer: (
      <g>
        <polygon
          points={`${pt(13.9, drawerSolid.y + drawerSolid.d, 2.85)} ${pt(14.8, drawerSolid.y + drawerSolid.d, 2.85)} ${pt(14.8, drawerSolid.y + drawerSolid.d, 2.55)} ${pt(13.9, drawerSolid.y + drawerSolid.d, 2.55)}`}
          fill={T.highlighter}
        />
        {scene === "wardrobe" && (
          <g>
            <Coin x={14} y={7.6} z={3.3} />
            <Coin x={14.5} y={8.1} z={3.3} />
            <Coin x={14.5} y={8.1} z={3.52} />
          </g>
        )}
      </g>
    ),
  };

  // Painter's order: farther things (smaller x + y at their centre) first.
  type Layer =
    | { kind: "solid"; solid: Solid; depth: number }
    | { kind: "reva"; depth: number }
    | { kind: "tomato"; depth: number };
  const layers: Layer[] = [
    ...SOLIDS.filter((solid) => shows(solid.id)).map((solid): Layer => ({ kind: "solid", solid, depth: solid.x + solid.w / 2 + solid.y + solid.d / 2 })),
    ...(shows("drawer") ? [{ kind: "solid" as const, solid: drawerSolid, depth: 100 }] : []),
    ...(def.reva ? [{ kind: "reva" as const, depth: def.reva.x + def.reva.y }] : []),
    ...(shows("tomato") ? [{ kind: "tomato" as const, depth: TOMATO_SPOT.x + TOMATO_SPOT.y }] : []),
  ].sort((a, b) => a.depth - b.depth);

  const labels = DESK_LABELS.map((label) =>
    scene === "focus" && label.text === "Break games" ? { ...label, text: "Simon Says, round 4" } : label,
  ).filter((label) => scene === "hero" || (scene === "focus" && (label.text === "Focus" || label.text.startsWith("Simon"))));

  return (
    <svg
      viewBox={viewBox}
      preserveAspectRatio="xMidYMid slice"
      role="img"
      aria-label={SCENE_LABELS[scene]}
      data-scene={scene}
      className={className}
    >
      <SolidShape solid={DESK} />
      {labels.map((label) => (
        <TopText key={label.text} x={label.x} y={label.y} size={label.size} fill={T.pencil} italic>
          {label.text}
        </TopText>
      ))}
      {scene === "focus" && (
        <TopText x={3.2} y={8.95} size={0.95} weight={600}>
          18:42
        </TopText>
      )}
      {scene === "wardrobe" && (
        <g>
          <polygon points={`${pt(11.7, 8.75)} ${pt(15, 8.75)} ${pt(15, 9.3)} ${pt(11.7, 9.3)}`} fill={T.highlighter} />
          <TopText x={11.85} y={9.15} size={0.32} weight={600}>Scholar Beanie, 90 coins</TopText>
        </g>
      )}
      {scene === "focus" && <CheckInNote />}
      {shows("pencil") && <Pencil />}
      {shows("coins") && (
        <g>
          <Coin x={10.9} y={8.9} />
          <Coin x={11.3} y={9.3} />
          <Coin x={11.3} y={9.3} z={0.22} />
        </g>
      )}
      {shows("star") && <Star />}
      {layers.map((layer) =>
        layer.kind === "reva" ? (
          <Reva key="reva" {...def.reva!} />
        ) : layer.kind === "tomato" ? (
          <Tomato key="tomato" />
        ) : (
          <g key={layer.solid.id}>
            <SolidShape solid={layer.solid} />
            {decorate[layer.solid.id]}
          </g>
        ),
      )}
    </svg>
  );
}
