// The calendar layer: given a program document and a date, work out which day
// of the season it is, which phase that day falls in, and which workout resolves
// for it.
//
// Every function here takes the program explicitly and holds no state, so the
// browser and the test runner can call the same code. Native ES module — there
// is no build step and there must not be one.

export const parseDate = (s) => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
};

export const fmt = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export const addDays = (d, n) => {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
};

export const startDateOf = (program) => parseDate(program.startDate);
export const seasonDaysOf = (program) => program.seasonDays;
export const cycleWeeksOf = (program) =>
  program.cycle.blocks.reduce((a, b) => a + b.weeks, 0);

// Counting in whole local days rather than elapsed milliseconds. A local day is
// not always 86,400,000 ms — a spring-forward day is 23 hours — so dividing the
// elapsed time truncates and loses a day for the rest of the season. Projecting
// the calendar date onto a UTC timestamp strips the offset entirely, which makes
// the subtraction exact and keeps this in step with dateOfDay, which walks the
// calendar via setDate.
const calendarDay = (d) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000;

// Day 1 is the start date. Days before it come back zero or negative, which is
// how the pre-season countdown renders.
export const dayNumOf = (program, d) =>
  calendarDay(d) - calendarDay(startDateOf(program)) + 1;

export const dateOfDay = (program, n) => addDays(startDateOf(program), n - 1);

// Which block of the repeating cycle a given within-cycle week falls in.
// A one-block cycle collapses to "always this phase", which is how a simple
// program (single routine, no periodization) works without special-casing.
export function blockForCycleWeek(program, cw) {
  let acc = 0;
  for (const b of program.cycle.blocks) {
    acc += b.weeks;
    if (cw <= acc) return b;
  }
  return program.cycle.blocks[program.cycle.blocks.length - 1];
}

export function phaseOf(program, dayNum) {
  const totalWeeks = Math.ceil(seasonDaysOf(program) / 7);
  const w = Math.min(Math.floor((dayNum - 1) / 7) + 1, totalWeeks);
  const cycleLen = cycleWeeksOf(program);
  const cw = ((w - 1) % cycleLen) + 1;
  const cycle = Math.floor((w - 1) / cycleLen) + 1;
  const cruise = (program.cycle.cruiseWeeks || []).includes(cw);
  return { week: w, cycle, cw, phase: blockForCycleWeek(program, cw).phase, cruise };
}

// The weekday picks the day type; the phase picks the workout for that type,
// falling back to the "*" key which means "every day type".
export function workoutFor(program, dayNum, date) {
  const p = phaseOf(program, dayNum);
  const type = program.dayTypes[String(date.getDay())];
  const ph = program.phases[p.phase] || { workouts: {} };
  const wo = ph.workouts[type] || ph.workouts["*"] || { main: "" };
  return { p, type, wo, tempo: ph.tempo || "" };
}

// Day ranges of each phase block across the season, for the Perfect Phase badge.
export function phaseBlockRanges(program) {
  const ranges = [];
  const season = seasonDaysOf(program);
  const totalWeeks = Math.ceil(season / 7);
  let w = 1;
  while (w <= totalWeeks) {
    const cw = ((w - 1) % cycleWeeksOf(program)) + 1;
    const b = blockForCycleWeek(program, cw);
    let acc = 0;
    let blockStartCw = 1;
    for (const x of program.cycle.blocks) {
      if (x === b) {
        blockStartCw = acc + 1;
        break;
      }
      acc += x.weeks;
    }
    const startW = w - (cw - blockStartCw);
    const endW = startW + b.weeks - 1;
    ranges.push({ startDay: (startW - 1) * 7 + 1, endDay: Math.min(endW * 7, season) });
    w = endW + 1;
  }
  return ranges;
}
