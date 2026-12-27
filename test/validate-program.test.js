import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { validateProgram } from "../src/worker.js";

// A known-good program. Each test overrides exactly one thing, so a failure
// names the branch that broke rather than "something in here is invalid".
const valid = () => ({
  name: "Daily 10",
  baseMinutes: 10,
  startDate: "2026-08-01",
  seasonDays: 365,
  extensions: [{ id: "ext1", label: "+5", xp: 3 }],
  dayTypes: { 0: "Daily", 1: "Daily", 2: "Daily", 3: "Daily", 4: "Daily", 5: "Daily", 6: "Daily" },
  cycle: { blocks: [{ phase: "Base", weeks: 1 }], cruiseWeeks: [] },
  phases: { Base: { tempo: "", workouts: { "*": { main: "Ten honest minutes." } } } },
});

const withOverride = (patch) => ({ ...valid(), ...patch });

describe("a program that should pass", () => {
  it("accepts the baseline", () => {
    expect(validateProgram(valid())).toBeNull();
  });

  it("accepts per-day-type workouts instead of a wildcard", () => {
    const p = valid();
    p.dayTypes = { 0: "Rest", 1: "Move", 2: "Move", 3: "Move", 4: "Move", 5: "Move", 6: "Rest" };
    p.phases.Base.workouts = { Rest: { main: "Walk." }, Move: { main: "Run." } };
    expect(validateProgram(p)).toBeNull();
  });

  it("accepts zero extensions", () => {
    expect(validateProgram(withOverride({ extensions: [] }))).toBeNull();
  });

  it("accepts a multi-block periodized cycle", () => {
    const p = valid();
    p.cycle.blocks = [{ phase: "Base", weeks: 4 }, { phase: "Peak", weeks: 2 }];
    p.phases.Peak = { tempo: "Hard.", workouts: { "*": { main: "Intervals." } } };
    expect(validateProgram(p)).toBeNull();
  });
});

describe("shape of the document itself", () => {
  it("rejects a non-object", () => {
    expect(validateProgram(null)).toBe("Program must be an object.");
    expect(validateProgram("nope")).toBe("Program must be an object.");
    expect(validateProgram(42)).toBe("Program must be an object.");
  });

  it("rejects an array", () => {
    expect(validateProgram([])).toBe("Program must be an object.");
  });

  it("rejects a program over the size cap", () => {
    const p = valid();
    p.phases.Base.workouts["*"].main = "x".repeat(200_001);
    expect(validateProgram(p)).toBe("Program is too large.");
  });
});

describe("name, duration, start date", () => {
  it("rejects a missing name", () => {
    expect(validateProgram(withOverride({ name: undefined }))).toBe("Program needs a name.");
  });

  it("rejects a whitespace-only name", () => {
    expect(validateProgram(withOverride({ name: "   " }))).toBe("Program needs a name.");
  });

  it("rejects baseMinutes outside 1-600", () => {
    const msg = "baseMinutes must be between 1 and 600.";
    expect(validateProgram(withOverride({ baseMinutes: 0 }))).toBe(msg);
    expect(validateProgram(withOverride({ baseMinutes: 601 }))).toBe(msg);
    expect(validateProgram(withOverride({ baseMinutes: "20" }))).toBe(msg);
    expect(validateProgram(withOverride({ baseMinutes: NaN }))).toBe(msg);
  });

  it("accepts baseMinutes at both bounds", () => {
    expect(validateProgram(withOverride({ baseMinutes: 1 }))).toBeNull();
    expect(validateProgram(withOverride({ baseMinutes: 600 }))).toBeNull();
  });

  it("rejects seasonDays outside 1-3650, or non-integer", () => {
    const msg = "seasonDays must be between 1 and 3650.";
    expect(validateProgram(withOverride({ seasonDays: 0 }))).toBe(msg);
    expect(validateProgram(withOverride({ seasonDays: 3651 }))).toBe(msg);
    expect(validateProgram(withOverride({ seasonDays: 30.5 }))).toBe(msg);
  });

  it("rejects a start date that is not YYYY-MM-DD", () => {
    const msg = "startDate must be YYYY-MM-DD.";
    expect(validateProgram(withOverride({ startDate: null }))).toBe(msg);
    expect(validateProgram(withOverride({ startDate: "01/08/2026" }))).toBe(msg);
    expect(validateProgram(withOverride({ startDate: "2026-8-1" }))).toBe(msg);
  });
});

describe("extensions", () => {
  it("rejects a non-array", () => {
    expect(validateProgram(withOverride({ extensions: {} }))).toBe("extensions must be an array.");
  });

  it("rejects more than six tiers", () => {
    const many = Array.from({ length: 7 }, (_, i) => ({ id: `ext${i}`, label: "+5", xp: 3 }));
    expect(validateProgram(withOverride({ extensions: many }))).toBe("At most 6 extension tiers.");
  });

  it("accepts exactly six tiers", () => {
    const six = Array.from({ length: 6 }, (_, i) => ({ id: `ext${i}`, label: "+5", xp: 3 }));
    expect(validateProgram(withOverride({ extensions: six }))).toBeNull();
  });

  it("rejects an id that is not lowercase alphanumeric", () => {
    expect(validateProgram(withOverride({ extensions: [{ id: "EXT1", label: "+5", xp: 3 }] })))
      .toBe("Bad extension id.");
    expect(validateProgram(withOverride({ extensions: [{ id: "ext-1", label: "+5", xp: 3 }] })))
      .toBe("Bad extension id.");
    expect(validateProgram(withOverride({ extensions: [{ id: "", label: "+5", xp: 3 }] })))
      .toBe("Bad extension id.");
  });

  it("rejects duplicate ids", () => {
    const dup = [{ id: "ext1", label: "+5", xp: 3 }, { id: "ext1", label: "+25", xp: 7 }];
    expect(validateProgram(withOverride({ extensions: dup }))).toBe("Duplicate extension id.");
  });

  it("rejects a label over twelve characters", () => {
    expect(validateProgram(withOverride({ extensions: [{ id: "ext1", label: "x".repeat(13), xp: 3 }] })))
      .toBe("Bad extension label.");
  });

  it("rejects xp outside 0-100", () => {
    const msg = "Extension xp must be 0-100.";
    expect(validateProgram(withOverride({ extensions: [{ id: "ext1", label: "+5", xp: -1 }] }))).toBe(msg);
    expect(validateProgram(withOverride({ extensions: [{ id: "ext1", label: "+5", xp: 101 }] }))).toBe(msg);
  });
});

describe("day types", () => {
  it("rejects a non-object", () => {
    expect(validateProgram(withOverride({ dayTypes: null }))).toBe("dayTypes must be an object.");
  });

  it("names the specific weekday that is missing", () => {
    const p = valid();
    delete p.dayTypes[3];
    expect(validateProgram(p)).toBe("dayTypes needs a name for weekday 3.");
  });

  it("rejects an empty day type name", () => {
    const p = valid();
    p.dayTypes[0] = "  ";
    expect(validateProgram(p)).toBe("dayTypes needs a name for weekday 0.");
  });
});

describe("cycle blocks", () => {
  it("rejects a missing or empty block list", () => {
    const msg = "cycle.blocks must be a non-empty array.";
    expect(validateProgram(withOverride({ cycle: {} }))).toBe(msg);
    expect(validateProgram(withOverride({ cycle: { blocks: [] } }))).toBe(msg);
  });

  it("rejects more than 24 blocks", () => {
    const p = valid();
    p.cycle.blocks = Array.from({ length: 25 }, () => ({ phase: "Base", weeks: 1 }));
    expect(validateProgram(p)).toBe("At most 24 cycle blocks.");
  });

  it("rejects a block with no phase", () => {
    const p = valid();
    p.cycle.blocks = [{ weeks: 1 }];
    expect(validateProgram(p)).toBe("Each cycle block needs a phase.");
  });

  it("rejects block weeks outside 1-52", () => {
    const msg = "Block weeks must be 1-52.";
    const p = valid();
    p.cycle.blocks = [{ phase: "Base", weeks: 0 }];
    expect(validateProgram(p)).toBe(msg);
    p.cycle.blocks = [{ phase: "Base", weeks: 53 }];
    expect(validateProgram(p)).toBe(msg);
  });

  it("names the phase a block references but does not exist", () => {
    const p = valid();
    p.cycle.blocks = [{ phase: "Ghost", weeks: 1 }];
    expect(validateProgram(p)).toBe('cycle references missing phase "Ghost".');
  });

  it("rejects non-array cruise weeks", () => {
    const p = valid();
    p.cycle.cruiseWeeks = 4;
    expect(validateProgram(p)).toBe("cruiseWeeks must be an array.");
  });

  it("allows cruise weeks to be omitted entirely", () => {
    const p = valid();
    delete p.cycle.cruiseWeeks;
    expect(validateProgram(p)).toBeNull();
  });
});

describe("phases and workouts", () => {
  it("rejects more than 24 phases", () => {
    const p = valid();
    for (let i = 0; i < 24; i++) {
      p.phases[`P${i}`] = { workouts: { "*": { main: "x" } } };
    }
    expect(validateProgram(p)).toBe("At most 24 phases.");
  });

  it("rejects a phase that is not an object", () => {
    const p = valid();
    p.phases.Base = "nope";
    expect(validateProgram(p)).toBe('Phase "Base" must be an object.');
  });

  it("rejects a non-string tempo", () => {
    const p = valid();
    p.phases.Base.tempo = 5;
    expect(validateProgram(p)).toBe('Phase "Base" tempo must be a string.');
  });

  it("rejects a phase with no workouts object", () => {
    const p = valid();
    delete p.phases.Base.workouts;
    expect(validateProgram(p)).toBe('Phase "Base" needs workouts.');
  });

  it("rejects a phase with an empty workouts object", () => {
    const p = valid();
    p.phases.Base.workouts = {};
    expect(validateProgram(p)).toBe('Phase "Base" needs at least one workout.');
  });

  it("rejects more than 32 workouts in a phase", () => {
    const p = valid();
    for (let i = 0; i < 32; i++) p.phases.Base.workouts[`w${i}`] = { main: "x" };
    expect(validateProgram(p)).toBe('Phase "Base" has too many workouts.');
  });

  it("rejects a workout that is not an object", () => {
    const p = valid();
    p.phases.Base.workouts["*"] = "just do it";
    expect(validateProgram(p)).toBe('Workout "Base/*" must be an object.');
  });

  it("rejects a workout with neither a main string nor steps", () => {
    const p = valid();
    p.phases.Base.workouts["*"] = { notes: "hi" };
    expect(validateProgram(p)).toBe('Workout "Base/*" needs a main string or steps.');
  });

  it("rejects a non-string extension body on a workout", () => {
    const p = valid();
    p.phases.Base.workouts["*"] = { main: "Run.", ext1: 5 };
    expect(validateProgram(p)).toBe('Workout "Base/*" extension "ext1" must be a string.');
  });

  it("names the day type left with no workout and no wildcard", () => {
    const p = valid();
    p.dayTypes[0] = "Rest";
    p.phases.Base.workouts = { Daily: { main: "Run." } };
    expect(validateProgram(p)).toBe('Phase "Base" has no workout for day type "Rest" and no "*" fallback.');
  });
});

// Two branches are reachable only through prototype-chain lookups, because the
// block loop tests `!p.phases[b.phase]` rather than own-property existence.
// They are covered so the branch count is honest, and documented in MTC-185
// as a validator quirk worth a follow-up.
describe("branches reachable only via the prototype chain", () => {
  it("rejects a non-object phases map", () => {
    const p = valid();
    p.phases = "abc";
    p.cycle.blocks = [{ phase: "length", weeks: 1 }];
    expect(validateProgram(p)).toBe("phases must be an object.");
  });

  it("rejects a phases map with no own phases", () => {
    const p = valid();
    p.phases = {};
    p.cycle.blocks = [{ phase: "toString", weeks: 1 }];
    expect(validateProgram(p)).toBe("Program needs at least one phase.");
  });
});

describe("the shipped templates", () => {
  const load = (f) => JSON.parse(readFileSync(new URL(`../public/programs/${f}`, import.meta.url)));

  it("accepts daily-20.json as shipped", () => {
    expect(validateProgram(load("daily-20.json"))).toBeNull();
  });

  it("accepts blank.json once the client fills in the start date", () => {
    const blank = load("blank.json");
    // Shipped with a null startDate; the client stamps today before sending.
    expect(validateProgram(blank)).toBe("startDate must be YYYY-MM-DD.");
    blank.startDate = "2026-08-06";
    expect(validateProgram(blank)).toBeNull();
  });
});
