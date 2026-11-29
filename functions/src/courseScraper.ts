import { JSDOM } from "jsdom";
import { currentTermId } from "./term.js";

export interface ScheduledMeeting {
  location: string;
  day: string;
  startTime: string;
  endTime: string;
}

export interface Section {
  crn: number;
  department: string;
  courseID: number;
  // Raw course-number token, including a writing suffix such as "2441W".
  courseCode: string;
  section: string;
  name: string;
  credit: string;
  instructors: string[];
  schedule: ScheduledMeeting[];
  startDate: string;
  endDate: string;
}

const SECTION_STATUSES = new Set(["OPEN", "CLOSED", "WAITLIST"]);

const SCHEDULE_URL = "https://my.gwu.edu/mod/pws/print.cfm";

function splitSubject(input: string): [string, string] {
  const [dept = "", code = ""] = input.trim().split(/\s+/);
  return [dept, code];
}

// "CSCI 1010" -> ["CSCI", 1010]
// The numeric id drops a trailing writing suffix; courseCode keeps it.
export function normalizeSubject(input: string): [string, number] {
  const [dept, code] = splitSubject(input);
  return [dept, Number.parseInt(code, 10) || 0];
}

export function sectionDocumentId(
  section: Pick<Section, "department" | "courseCode" | "section">,
): string {
  return `${section.department}-${section.courseCode}-${section.section}`;
}

// "8/24-12/14" -> ["8/24", "12/14"]
// Uses a non-greedy regex split so that slash-delimited dates (M/D/YY) containing
// no hyphens are matched as a single token on each side of the range separator.
export function parseFromTo(input: string): [string, string] {
  const m = input.trim().match(/^(.+?)\s*-\s*(.+)$/);
  if (!m) {
    console.warn(
      `parseFromTo: could not parse range from ${JSON.stringify(input)}`,
    );
    return ["", ""];
  }
  return [m[1]!.trim(), m[2]!.trim()];
}

export function parseDayTimes(
  dayTimesRaw: string,
  locationsRaw: string,
): ScheduledMeeting[] {
  // A course listing may contain multiple meeting blocks joined with "AND"
  const dayTimes = dayTimesRaw.split("AND").map((s) => s.trim());
  const locations = locationsRaw.split("AND").map((s) => s.trim());

  if (dayTimes.length !== locations.length) {
    console.warn("daytimes and locations did not have same number of tokens");
  }

  const joined = dayTimes.map(
    (daytime, idx) => `${daytime}&${locations[idx] ?? ""}`,
  );

  const results: ScheduledMeeting[] = [];

  for (const entry of new Set(joined)) {
    const [daytimePart = "", locationPart = ""] = entry.split("&");

    // Require a day-of-week prefix followed by at least one time so that
    // strings like "TBA" don't parse "T" as Tuesday.
    const times = daytimePart.match(/\d\d:\d\d[APM]+/g) ?? [];
    if (times.length === 0) continue;

    const daysMatch = daytimePart.match(/^[MTWRF]+/);
    const days = (daysMatch?.[0] ?? "").split("");
    const startTime = times[0] ?? "";
    const endTime = times[1] ?? "";

    for (const day of days) {
      results.push({ location: locationPart, day, startTime, endTime });
    }
  }

  return results;
}

function cellText(
  cells: ArrayLike<{ textContent: string | null }>,
  idx: number,
): string {
  return cells[idx]?.textContent ?? "";
}

export async function scrapeSections(
  campId = "1",
  termId = currentTermId(),
  subjId = "CSCI",
): Promise<Section[]> {
  const url = `${SCHEDULE_URL}?campId=${campId}&termId=${termId}&subjId=${subjId}`;
  // A hung response would otherwise hold the worker until the function timeout.
  const response = await fetch(url, {
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    throw new Error(`Failed to fetch ${url}: ${response.status}`);
  }
  const text = await response.text();
  const dom = new JSDOM(text);

  const courses: Section[] = [];
  const seenCrns = new Set<number>();
  // Labs and cross-lists are later rows in the same table. A cross-list also
  // reprints the parent CRN, so keep the first copy of each CRN only.
  const rows = dom.window.document.querySelectorAll("tr");

  for (const row of rows) {
    const cells = row.cells;
    const status = cellText(cells, 0).trim();
    if (!SECTION_STATUSES.has(status)) continue;

    const crnText = cells[1]?.textContent;
    if (crnText == null) {
      console.warn("crn was unexpectedly null; skipping course");
      continue;
    }
    const crn = Number.parseInt(crnText, 10);

    const subject = cellText(cells, 2);
    // Section may be prefixed by a letter (e.g. "O10"), so keep as string
    const section = cellText(cells, 3);
    const name = cellText(cells, 4);
    // Credit may be a range or "ARR", so keep as string
    const credit = cellText(cells, 5).trim();
    const instructors = cellText(cells, 6)
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean);

    const locationRaw = cellText(cells, 7);
    const dayTimeRaw = cellText(cells, 8);
    const [department, courseCode] = splitSubject(subject);
    const courseID = Number.parseInt(courseCode, 10) || 0;
    if (courseID === 0 || courseCode === "" || Number.isNaN(crn)) {
      console.warn(
        `Skipping section with unparseable subject/crn: subject=${JSON.stringify(subject)} crn=${crnText}`,
      );
      continue;
    }
    if (seenCrns.has(crn)) continue;
    const schedule = parseDayTimes(dayTimeRaw, locationRaw);

    const [startDate, endDate] = parseFromTo(cellText(cells, 9));

    seenCrns.add(crn);
    courses.push({
      crn,
      department,
      courseID,
      courseCode,
      section,
      name,
      credit,
      instructors,
      schedule,
      startDate,
      endDate,
    });
  }

  return courses;
}
