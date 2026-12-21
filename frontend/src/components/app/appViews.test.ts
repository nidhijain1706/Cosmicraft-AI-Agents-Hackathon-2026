import { describe, expect, it } from "vitest";

import { APP_VIEWS, hrefForView, viewForPath } from "@/components/app/appViews";

describe("app views", () => {
  it("maps every route to its view and back", () => {
    for (const view of APP_VIEWS) {
      expect(viewForPath(view.href)).toBe(view.id);
      expect(hrefForView(view.id)).toBe(view.href);
    }
  });
  it("treats trailing slashes and unknown paths sensibly", () => {
    expect(viewForPath("/app/study/")).toBe("chat");
    expect(viewForPath("/app/nope")).toBe("today");
    expect(viewForPath(null)).toBe("today");
  });
  it("keeps the old tab ids, with Games right after Focus", () => {
    expect(APP_VIEWS.map((v) => v.id)).toEqual(["today", "chat", "focus", "games", "store", "memory"]);
  });
});
