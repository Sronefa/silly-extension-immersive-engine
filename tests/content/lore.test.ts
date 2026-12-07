import { describe, expect, it } from "vitest";
import { AERTH_ENTRIES, AERTH_LORE, loreText } from "../../src/content/lore";
import { WORLD_ENTRIES } from "../../src/content/card";
import { GODS } from "../../src/systems/magic/packs";
import { FANTASY_CALENDAR } from "../../src/systems/time";

/** Real-world names that must never reach the narrator (the lore echoes Earth but names nothing real). */
const REAL = [
  "Earth",
  "Germany",
  "France",
  "Italy",
  "Spain",
  "Portugal",
  "Britain",
  "England",
  "Russia",
  "Poland",
  "Europe",
  "Africa",
  "Asia",
  "Japan",
  "China",
  "Nile",
  "Rhine",
  "Danube",
  "Alps",
  "Sahara",
  "Baltic",
  "Mediterranean",
  "Caucasus",
  "Balkan",
  "Anatolia",
  "Carpathian",
  "Pacific",
  "Atlantic",
  "Scandinavia",
  "Hungary",
  "Greece",
  "Constantinople",
  "Rome",
  "Christ",
  "Islam",
  "Muslim",
  "Jewish",
  "Buddh",
  "pope",
];

describe("Aerth lore", () => {
  it("is extensive and every id is unique", () => {
    expect(AERTH_LORE.length).toBeGreaterThanOrEqual(120);
    expect(new Set(AERTH_LORE.map((e) => e.id)).size).toBe(AERTH_LORE.length);
  });

  it("links only to entries that exist", () => {
    const ids = new Set(AERTH_LORE.map((e) => e.id));
    for (const e of AERTH_LORE)
      for (const l of e.links ?? [])
        expect(ids.has(l), `${e.id} -> ${l}`).toBe(true);
  });

  it("names nothing from the real world in what the narrator reads", () => {
    for (const e of AERTH_LORE) {
      const text = loreText(e);
      for (const w of REAL)
        expect(text.includes(w), `${e.id} mentions ${w}`).toBe(false);
      expect(/\becho\b/.test(text), `${e.id} says "echo"`).toBe(false);
    }
  });

  it("never puts the hidden truth into the prompt", () => {
    for (const e of AERTH_LORE.filter((x) => x.truth))
      expect(loreText(e)).not.toContain(e.truth!.slice(0, 40));
  });

  it("uses keys that do not fire inside ordinary words", () => {
    for (const e of AERTH_LORE) {
      if (e.constant) continue;
      expect(e.keys.length, e.id).toBeGreaterThan(0);
      for (const k of e.keys)
        expect(k.trim().length >= 4 || k.includes(" "), `${e.id}: "${k}"`).toBe(
          true,
        );
    }
  });

  it("keeps entries short and plain (one subject, no instructions)", () => {
    for (const e of AERTH_LORE) {
      expect(e.belief.length, e.id).toBeLessThan(1200);
      expect((e.scholars ?? "").length, e.id).toBeLessThan(700);
      expect(
        /\b(you must|you should|always describe|never write|do not mention)\b/i.test(
          loreText(e),
        ),
        e.id,
      ).toBe(false);
    }
  });

  it("agrees with the engine packs (calendar, gods)", () => {
    expect(FANTASY_CALENDAR.era).toBe("AV");
    expect(FANTASY_CALENDAR.start.year).toBe(1452);
    const pantheons = new Set(Object.values(GODS).map((g) => g.pantheon));
    expect([...pantheons].sort()).toEqual([
      "concord",
      "none",
      "old-ones",
      "sun-tide",
      "thousand-shrines",
    ]);
    const text = AERTH_LORE.filter((e) => e.kind === "god")
      .map(loreText)
      .join("\n");
    for (const g of Object.values(GODS))
      expect(text.includes(g.name.replace(/^The /, "")), g.name).toBe(true);
  });

  it("goes into the narrator card lorebook", () => {
    expect(WORLD_ENTRIES.length).toBe(AERTH_ENTRIES.length + 2);
    expect(WORLD_ENTRIES.filter((e) => e.constant).length).toBe(1);
  });
});
