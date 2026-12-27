import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import * as Cal from "../public/js/calendar.js";

const load = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url)));
// The week-cycle version of the Daily 20 that the baseline was captured from. The
// shipped program has since moved to calendar months, which index.html resolves.
const daily20 = load("./fixtures/daily-20-cycle.json");
const gnarly = load("./fixtures/gnarly-program.json");
const blank = { ...load("../public/programs/blank.json"), startDate: "2026-08-06" };

// Captured from the pre-extraction code that lived inside index.html. If any of
// these move, the refactor changed behaviour and that is a bug, not an update.
const baseline = load("./fixtures/calendar-baseline.json");

const tableFor = (program) => {
  const rows = [];
  for (let n = 1; n <= Cal.seasonDaysOf(program); n++) {
    const d = Cal.dateOfDay(program, n);
    const { p, type, wo, tempo } = Cal.workoutFor(program, n, d);
    rows.push({
      n,
      date: Cal.fmt(d),
      dayNum: Cal.dayNumOf(program, d),
      type,
      phase: p.phase,
      cycle: p.cycle,
      cw: p.cw,
      week: p.week,
      cruise: p.cruise,
      tempo,
      main: wo.main ?? null,
      exts: Object.fromEntries(Object.entries(wo).filter(([k]) => k !== "main")),
    });
  }
  return { rows, ranges: Cal.phaseBlockRanges(program) };
};

describe("behaviour is unchanged from the pre-extraction code", () => {
  it.each([
    ["daily-20", daily20],
    ["blank", blank],
    ["gnarly", gnarly],
  ])("resolves every day of %s identically", (name, program) => {
    expect(tableFor(program)).toEqual(baseline[name]);
  });

  it("covers a meaningful number of days, so passing means something", () => {
    const total = Object.values(baseline).reduce((a, b) => a + b.rows.length, 0);
    expect(total).toBe(830);
  });
});

describe("date arithmetic", () => {
  it("formats dates in local time, not UTC", () => {
    expect(Cal.fmt(new Date(2026, 0, 5))).toBe("2026-01-05");
    expect(Cal.fmt(new Date(2026, 11, 31))).toBe("2026-12-31");
  });

  it("round-trips through parseDate", () => {
    expect(Cal.fmt(Cal.parseDate("2026-08-06"))).toBe("2026-08-06");
  });

  it("crosses month and year boundaries", () => {
    expect(Cal.fmt(Cal.addDays(Cal.parseDate("2026-01-31"), 1))).toBe("2026-02-01");
    expect(Cal.fmt(Cal.addDays(Cal.parseDate("2026-12-31"), 1))).toBe("2027-01-01");
  });

  it("steps dates by the calendar, unaffected by daylight saving", () => {
    const p = { ...gnarly, startDate: "2026-03-06" };
    expect(Cal.fmt(Cal.dateOfDay(p, 1))).toBe("2026-03-06");
    expect(Cal.fmt(Cal.dateOfDay(p, 4))).toBe("2026-03-09"); // DST began 03-08
  });

  it("counts whole days across a spring-forward transition", () => {
    // DST began 2026-03-08, making that day 23 hours long. Dividing elapsed
    // milliseconds by a fixed 86,400,000 used to truncate here and report 3.
    const p = { ...gnarly, startDate: "2026-03-06" };
    expect(Cal.dayNumOf(p, Cal.parseDate("2026-03-09"))).toBe(4);
    expect(Cal.dayNumOf(p, Cal.dateOfDay(p, 4))).toBe(4);
  });

  it("counts whole days across a fall-back transition", () => {
    // The 25-hour day used to round the other way and happened to cancel the
    // spring-forward error out. It must now be exact on its own.
    const p = { ...gnarly, startDate: "2026-10-30" };
    expect(Cal.dayNumOf(p, Cal.parseDate("2026-11-02"))).toBe(4);
  });

  it("round-trips every day of a long season, whichever month it starts in", () => {
    // The defect showed up only for seasons that met spring-forward without a
    // preceding fall-back to cancel it — 238 wrong days for a January start,
    // none for a July one. Starting in all twelve months covers both orders.
    for (let month = 1; month <= 12; month++) {
      const startDate = `2026-${String(month).padStart(2, "0")}-15`;
      const p = { ...gnarly, startDate, seasonDays: 400 };
      for (let n = 1; n <= 400; n++) {
        expect(Cal.dayNumOf(p, Cal.dateOfDay(p, n)), `${startDate} day ${n}`).toBe(n);
      }
    }
  });

  it("still round-trips the live season, which was never affected", () => {
    // Rob's season starts 2026-07-19: it crossed fall-back (+1h) before
    // spring-forward (-1h) and the two cancelled, so this passed before the fix
    // too. It must keep passing — the fix must not perturb the working case.
    for (let n = 1; n <= Cal.seasonDaysOf(daily20); n++) {
      expect(Cal.dayNumOf(daily20, Cal.dateOfDay(daily20, n))).toBe(n);
    }
  });

  it("numbers day 1 as the start date", () => {
    expect(Cal.dayNumOf(daily20, Cal.parseDate(daily20.startDate))).toBe(1);
  });

  it("returns zero and negatives before the season starts", () => {
    expect(Cal.dayNumOf(daily20, Cal.parseDate("2026-07-18"))).toBe(0);
    expect(Cal.dayNumOf(daily20, Cal.parseDate("2026-07-12"))).toBe(-6);
  });

  it("dateOfDay and dayNumOf are inverses across the whole season", () => {
    for (let n = 1; n <= Cal.seasonDaysOf(daily20); n++) {
      expect(Cal.dayNumOf(daily20, Cal.dateOfDay(daily20, n))).toBe(n);
    }
  });
});

describe("phase and cycle resolution", () => {
  it("walks the blocks in order and repeats the cycle", () => {
    // gnarly: Base 3 weeks, Peak 2 weeks, so a 5-week cycle.
    expect(Cal.phaseOf(gnarly, 1).phase).toBe("Base");
    expect(Cal.phaseOf(gnarly, 15).phase).toBe("Base");   // week 3
    expect(Cal.phaseOf(gnarly, 22).phase).toBe("Peak");   // week 4
    expect(Cal.phaseOf(gnarly, 36).phase).toBe("Base");   // week 6, cycle 2
  });

  it("counts cycles from one", () => {
    expect(Cal.phaseOf(gnarly, 1).cycle).toBe(1);
    expect(Cal.phaseOf(gnarly, 36).cycle).toBe(2);
  });

  it("flags cruise weeks by their within-cycle position", () => {
    expect(Cal.phaseOf(gnarly, 15).cruise).toBe(true);   // cw 3
    expect(Cal.phaseOf(gnarly, 1).cruise).toBe(false);   // cw 1
    expect(Cal.phaseOf(gnarly, 99).cruise).toBe(true);   // cw 3 again, cycle 3
  });

  it("clamps the final partial week rather than running past the season", () => {
    const season = Cal.seasonDaysOf(gnarly);
    expect(Cal.phaseOf(gnarly, season).week).toBeLessThanOrEqual(Math.ceil(season / 7));
  });

  it("collapses to a single phase when the cycle has one block", () => {
    const phases = new Set();
    for (let n = 1; n <= 60; n++) phases.add(Cal.phaseOf(blank, n).phase);
    expect([...phases]).toEqual(["Base"]);
  });
});

describe("workout resolution", () => {
  it("picks the workout for the weekday's day type", () => {
    const monday = Cal.parseDate("2026-03-16");
    expect(monday.getDay()).toBe(1);
    const { type, wo } = Cal.workoutFor(gnarly, Cal.dayNumOf(gnarly, monday), monday);
    expect(type).toBe("Push");
    expect(wo.main).toBe("Press.");
  });

  it("carries the phase tempo alongside the workout", () => {
    const d = Cal.dateOfDay(gnarly, 1);
    expect(Cal.workoutFor(gnarly, 1, d).tempo).toBe("Easy.");
  });

  it("falls back to the wildcard key for every day type", () => {
    for (let n = 1; n <= 14; n++) {
      const d = Cal.dateOfDay(blank, n);
      expect(Cal.workoutFor(blank, n, d).wo).toBe(blank.phases.Base.workouts["*"]);
    }
  });

  it("returns an empty workout rather than throwing on an unknown phase", () => {
    const broken = { ...gnarly, phases: {} };
    const d = Cal.dateOfDay(broken, 1);
    expect(Cal.workoutFor(broken, 1, d).wo).toEqual({ main: "" });
  });

  it("exposes extension bodies on the resolved workout", () => {
    const monday = Cal.parseDate("2026-03-16");
    const { wo } = Cal.workoutFor(gnarly, Cal.dayNumOf(gnarly, monday), monday);
    expect(wo.ext1).toBe("Add dips.");
  });
});

describe("phase block ranges", () => {
  it("tiles the season with no gaps and no overlaps", () => {
    for (const program of [daily20, gnarly, blank]) {
      const ranges = Cal.phaseBlockRanges(program);
      expect(ranges[0].startDay).toBe(1);
      expect(ranges[ranges.length - 1].endDay).toBe(Cal.seasonDaysOf(program));
      for (let i = 1; i < ranges.length; i++) {
        expect(ranges[i].startDay).toBe(ranges[i - 1].endDay + 1);
      }
    }
  });

  it("never runs past the end of the season", () => {
    for (const r of Cal.phaseBlockRanges(gnarly)) {
      expect(r.endDay).toBeLessThanOrEqual(Cal.seasonDaysOf(gnarly));
    }
  });
});

describe("the module holds no state", () => {
  it("gives different answers for different programs called back to back", () => {
    const a = Cal.phaseOf(gnarly, 22).phase;
    const b = Cal.phaseOf(blank, 22).phase;
    expect(Cal.phaseOf(gnarly, 22).phase).toBe(a);
    expect(a).toBe("Peak");
    expect(b).toBe("Base");
  });
});
