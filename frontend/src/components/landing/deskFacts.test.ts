import * as THREE from "three";
import { describe, expect, it } from "vitest";

import type { DeskResponse } from "@/types/rebot";

import {
  DESK_PLACEHOLDERS,
  checkInQuestion,
  deskFactsFrom,
  fitText,
  notebookRuns,
  sceneDescription,
} from "./deskFacts";
import { deskLinkAt } from "./deskPointer";
import { DESK_LINKS, deskLinkFor } from "./world";

const desk = (patch: Partial<DeskResponse> = {}): DeskResponse => ({
  session_id: "student_default",
  name: "Nidhi",
  subject: "Organic Chemistry",
  exam: "Monday",
  weak_topic: "SN2 reactions",
  likes: "worked examples",
  simon_high_score: 7,
  current_streak: 4,
  today_minutes: 25,
  daily_goal_minutes: 60,
  coins: 120,
  ...patch,
});

describe("deskFactsFrom", () => {
  it("shows neutral placeholders, never an example student, until the facts load", () => {
    const facts = deskFactsFrom(null);
    expect(facts).toEqual(DESK_PLACEHOLDERS);
    const printed = JSON.stringify(facts) + notebookRuns(facts).map((run) => run.text).join(" ");
    for (const example of ["Aarav", "Linear Algebra", "Friday", "Eigenvalues", "hints first", "745", "3 days"]) {
      expect(printed).not.toContain(example);
    }
  });

  it("prints the student's own facts", () => {
    const facts = deskFactsFrom(desk());
    expect(facts).toMatchObject({
      name: "Nidhi",
      subject: "Organic Chemistry",
      exam: "Monday",
      weakTopic: "SN2 reactions",
      likes: "worked examples",
      simonHighScore: "7",
      streakDays: 4,
      streakLabel: "4 days",
      todayLine: "25 of 60 min today",
      coins: "120",
      checkInTopic: "SN2 reactions",
    });
    expect(notebookRuns(facts).map((run) => run.text)).toEqual([
      "Nidhi",
      "Studying",
      "Organic Chemistry",
      "Exam",
      "Monday",
      "Weak spot",
      "SN2 reactions",
      "Simon high score",
      "7",
      "Likes",
      "worked examples",
    ]);
    expect(sceneDescription("memory", facts)).toContain("Nidhi, studying Organic Chemistry, exam Monday");
  });

  it("fills only what REBOT doesn't know yet with placeholders", () => {
    const facts = deskFactsFrom(desk({ name: null, exam: "  ", weak_topic: null, likes: null, current_streak: 1 }));
    expect(facts.name).toBe(DESK_PLACEHOLDERS.name);
    expect(facts.exam).toBe(DESK_PLACEHOLDERS.exam);
    expect(facts.likes).toBe(DESK_PLACEHOLDERS.likes);
    expect(facts.subject).toBe("Organic Chemistry");
    expect(facts.streakLabel).toBe("1 day");
    // The check-in note asks about the weak spot, else the subject, else today's goal.
    expect(facts.checkInTopic).toBe("Organic Chemistry");
    expect(deskFactsFrom(desk({ weak_topic: null, subject: null })).checkInTopic).toBe("today's goal");
  });

  it("never prints nonsense counts", () => {
    const facts = deskFactsFrom(desk({ coins: -5, current_streak: Number.NaN, simon_high_score: 2.7, daily_goal_minutes: 0 }));
    expect(facts.coins).toBe("0");
    expect(facts.streakDays).toBe(0);
    expect(facts.simonHighScore).toBe("2");
    expect(facts.todayLine).toBe("25 of 60 min today");
  });
});

describe("fitText", () => {
  it("leaves text that fits alone", () => {
    expect(fitText("Nidhi", 2.2, 0.5)).toEqual({ text: "Nidhi", size: 0.5 });
  });

  it("shrinks a longer line to fit", () => {
    const fitted = fitText("Organic Chemistry", 2.2, 0.3);
    expect(fitted.text).toBe("Organic Chemistry");
    expect(fitted.size).toBeLessThan(0.3);
    expect(fitted.size).toBeGreaterThanOrEqual(0.3 * 0.6);
  });

  it("cuts what still doesn't fit at the smallest size", () => {
    const fitted = fitText("Thermodynamics and statistical mechanics", 2.2, 0.3);
    expect(fitted.text.endsWith("…")).toBe(true);
    expect(fitted.size).toBeCloseTo(0.18);
    expect(fitted.text.length * fitted.size * 0.56).toBeLessThanOrEqual(2.2);
  });

  it("keeps the check-in question inside the note", () => {
    const { topic } = checkInQuestion(deskFactsFrom(desk({ weak_topic: "integration by parts with substitution" })));
    expect(topic.text.length * topic.size * 0.56).toBeLessThanOrEqual(1.8);
  });
});

describe("desk links", () => {
  it("opens each part of the app from its object", () => {
    expect(DESK_LINKS[deskLinkFor("rebot")!].href).toBe("/app");
    for (const id of ["notebook", "pencil", "monitor", "monitor-neck"]) expect(DESK_LINKS[deskLinkFor(id)!].href, id).toBe("/app/study");
    for (const id of ["tomato", "note"]) expect(DESK_LINKS[deskLinkFor(id)!].href, id).toBe("/app/focus");
    expect(DESK_LINKS[deskLinkFor("calendar")!].href).toBe("/app/focus#streak");
    for (const id of ["pad-blue", "pad-yellow", "pad-pink", "pad-ink", "block"]) expect(DESK_LINKS[deskLinkFor(id)!].href, id).toBe("/app/games");
    for (const id of ["drawer", "chest", "coins"]) expect(DESK_LINKS[deskLinkFor(id)!].href, id).toBe("/app/wardrobe");
    for (const id of ["desk", "star", "eraser"]) expect(deskLinkFor(id), id).toBeNull();
  });
});

describe("deskLinkAt (the 3D desk's pointer)", () => {
  /** A camera looking straight down -z at the origin, 10 units wide. */
  function scene() {
    const root = new THREE.Group();
    const camera = new THREE.OrthographicCamera(-5, 5, 5, -5, 0.1, 100);
    camera.position.set(0, 0, 50);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    const box = (object: string | null, x: number, z: number) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshBasicMaterial());
      mesh.position.set(x, 0, z);
      if (object) mesh.userData.deskObject = object;
      root.add(mesh);
      mesh.updateMatrixWorld();
      return mesh;
    };
    return { root, camera, box };
  }
  const at = (x: number, y: number) => new THREE.Vector2(x, y);

  it("finds the link of the object under the pointer, through its parts", () => {
    const { root, camera, box } = scene();
    const tomato = box("tomato", -3, 0);
    const leaf = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), new THREE.MeshBasicMaterial());
    leaf.position.set(0, 0, 1.5);
    tomato.add(leaf); // a part added later (like a wardrobe item on REBOT) has no tag of its own
    leaf.updateMatrixWorld();
    box("calendar", 3, 0);
    expect(deskLinkAt(root, camera, at(-0.6, 0))).toBe("focus");
    expect(deskLinkAt(root, camera, at(0.6, 0))).toBe("streak");
    expect(deskLinkAt(root, camera, at(0, 0))).toBeNull(); // between them: nothing
  });

  it("takes the front-most object: the desk top hides what is under it", () => {
    const { root, camera, box } = scene();
    box("tomato", 0, 0);
    box(null, 0, 5); // the desk, in front
    expect(deskLinkAt(root, camera, at(0, 0))).toBeNull();
  });

  it("treats a part tagged as bare desk (REBOT's shadow) as the desk", () => {
    const { root, camera, box } = scene();
    const rebot = box("rebot", 0, 0);
    const shadow = new THREE.Mesh(new THREE.BoxGeometry(4, 4, 0.1), new THREE.MeshBasicMaterial());
    shadow.position.set(0, 0, 1.5);
    shadow.userData.deskObject = "";
    rebot.add(shadow);
    shadow.updateMatrixWorld();
    expect(deskLinkAt(root, camera, at(0, 0))).toBeNull();
    shadow.userData.deskObject = undefined; // untagged parts belong to REBOT
    expect(deskLinkAt(root, camera, at(0, 0))).toBe("rebot");
  });

  it("skips hidden and faded-out objects, and edge lines", () => {
    const { root, camera, box } = scene();
    box("calendar", 0, 0);
    const hidden = box("tomato", 0, 3);
    hidden.visible = false;
    const fading = box("drawer", 0, 4);
    (fading.material as THREE.MeshBasicMaterial).opacity = 0.2;
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(2, 2, 2)), new THREE.LineBasicMaterial());
    edges.position.set(0, 0, 6);
    edges.userData.deskObject = "rebot";
    root.add(edges);
    edges.updateMatrixWorld();
    expect(deskLinkAt(root, camera, at(0, 0))).toBe("streak");
  });
});
