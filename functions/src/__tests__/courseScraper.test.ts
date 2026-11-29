import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  normalizeSubject,
  parseDayTimes,
  parseFromTo,
  scrapeSections,
  sectionDocumentId,
} from "../courseScraper.js";

const fixture = (name: string) =>
  readFileSync(join(__dirname, "fixtures", name), "utf-8");

describe("normalizeSubject", () => {
  it("splits department and course id", () => {
    expect(normalizeSubject("CSCI 1010")).toEqual(["CSCI", 1010]);
  });

  it("handles multiple internal spaces", () => {
    expect(normalizeSubject("MAE   2170")).toEqual(["MAE", 2170]);
  });

  it("returns 0 for unparseable course id", () => {
    expect(normalizeSubject("CSCI")).toEqual(["CSCI", 0]);
  });

  it("trims whitespace", () => {
    expect(normalizeSubject("  EMSE 4197 ")).toEqual(["EMSE", 4197]);
  });
});

describe("sectionDocumentId", () => {
  it("keeps a writing course distinct from the same numbered course", () => {
    expect(
      sectionDocumentId({
        department: "CSCI",
        courseCode: "2541W",
        section: "10",
      }),
    ).toBe("CSCI-2541W-10");
    expect(
      sectionDocumentId({
        department: "CSCI",
        courseCode: "2541",
        section: "10",
      }),
    ).toBe("CSCI-2541-10");
  });
});

describe("parseFromTo", () => {
  it("splits a date range on the hyphen", () => {
    expect(parseFromTo("01/11/21-04/26/21")).toEqual(["01/11/21", "04/26/21"]);
  });

  it("trims whitespace around tokens", () => {
    expect(parseFromTo(" 8/24 - 12/14 ")).toEqual(["8/24", "12/14"]);
  });

  it("returns empty strings on malformed input", () => {
    expect(parseFromTo("not a range")).toEqual(["", ""]);
  });
});

describe("parseDayTimes", () => {
  it("expands multi-day meeting strings into per-day records", () => {
    expect(parseDayTimes("MWF 09:00AM - 09:50AM", "TOMPKINS 101")).toEqual([
      {
        location: "TOMPKINS 101",
        day: "M",
        startTime: "09:00AM",
        endTime: "09:50AM",
      },
      {
        location: "TOMPKINS 101",
        day: "W",
        startTime: "09:00AM",
        endTime: "09:50AM",
      },
      {
        location: "TOMPKINS 101",
        day: "F",
        startTime: "09:00AM",
        endTime: "09:50AM",
      },
    ]);
  });

  it("handles a single day meeting", () => {
    expect(parseDayTimes("R 06:10PM - 08:40PM", "REMOTE INSTR")).toEqual([
      {
        location: "REMOTE INSTR",
        day: "R",
        startTime: "06:10PM",
        endTime: "08:40PM",
      },
    ]);
  });

  it("splits multiple meeting blocks joined with AND", () => {
    const result = parseDayTimes(
      "MW 10:00AM - 11:00AM AND F 12:00PM - 12:50PM",
      "ROOM A AND ROOM B",
    );
    expect(result).toHaveLength(3);
    expect(result).toContainEqual({
      location: "ROOM A",
      day: "M",
      startTime: "10:00AM",
      endTime: "11:00AM",
    });
    expect(result).toContainEqual({
      location: "ROOM B",
      day: "F",
      startTime: "12:00PM",
      endTime: "12:50PM",
    });
  });

  it("deduplicates identical entries", () => {
    const result = parseDayTimes(
      "M 09:00AM - 09:50AM AND M 09:00AM - 09:50AM",
      "ROOM A AND ROOM A",
    );
    expect(result).toEqual([
      {
        location: "ROOM A",
        day: "M",
        startTime: "09:00AM",
        endTime: "09:50AM",
      },
    ]);
  });

  it("returns empty array when input has no day prefix", () => {
    expect(parseDayTimes("TBA", "TBA")).toEqual([]);
  });
});

describe("scrapeSections (against saved GW fixture)", () => {
  const html = fixture("gw-csci-202101.html");
  const fetchSpy = vi.spyOn(globalThis, "fetch");

  beforeEach(() => {
    fetchSpy.mockResolvedValue(new Response(html, { status: 200 }));
  });

  afterEach(() => {
    fetchSpy.mockReset();
  });

  it("keeps every open, closed, and waitlisted CRN once", async () => {
    const sections = await scrapeSections("1", "202101", "CSCI");
    const crns = sections.map((section) => section.crn);

    // Unique OPEN/CLOSED/WAITLIST CRNs in the fixture. Later rows are labs
    // and cross-lists; some CRNs are printed again under the other course.
    expect(sections).toHaveLength(171);
    expect(new Set(crns).size).toBe(crns.length);
    expect(crns).toContain(17195);
    expect(crns).toContain(18477);
    expect(crns).toContain(18565);
    expect(crns).toContain(15931);
    expect(crns).not.toContain(18475);
  });

  it("keeps the writing suffix on the course code", async () => {
    const sections = await scrapeSections("1", "202101", "CSCI");
    const writing = sections.find((section) => section.crn === 17191);
    expect(writing).toMatchObject({
      department: "CSCI",
      courseID: 2441,
      courseCode: "2441W",
      section: "10",
    });
    if (!writing) throw new Error("missing CRN 17191");
    expect(sectionDocumentId(writing)).toBe("CSCI-2441W-10");

    const plain = sections.find((section) => section.crn === 12906);
    if (!plain) throw new Error("missing CRN 12906");
    expect(plain.courseCode).toBe("1011");
    expect(sectionDocumentId(plain)).toBe("CSCI-1011-10");
  });

  it("parses a br-joined meeting and keeps 2541W", async () => {
    const sections = await scrapeSections("1", "202101", "CSCI");
    const writing = sections.find((section) => section.crn === 14844);
    if (!writing) throw new Error("missing CRN 14844");
    expect(writing).toMatchObject({
      department: "CSCI",
      courseID: 2541,
      courseCode: "2541W",
      section: "10",
      schedule: [
        {
          location: "REMOTE INSTR",
          day: "M",
          startTime: "12:45PM",
          endTime: "02:00PM",
        },
        {
          location: "REMOTE INSTR",
          day: "W",
          startTime: "12:45PM",
          endTime: "02:00PM",
        },
      ],
    });
    expect(sectionDocumentId(writing)).toBe("CSCI-2541W-10");
  });

  it("calls the GW print endpoint with the supplied params", async () => {
    await scrapeSections("3", "202503", "MAE");
    expect(fetchSpy).toHaveBeenCalledWith(
      "https://my.gwu.edu/mod/pws/print.cfm?campId=3&termId=202503&subjId=MAE",
      { signal: expect.any(AbortSignal) },
    );
  });

  it("defaults an omitted term to the current term, not Spring 2021", async () => {
    const { currentTermId } = await import("../index.js");
    await scrapeSections();
    expect(fetchSpy).toHaveBeenCalledWith(
      `https://my.gwu.edu/mod/pws/print.cfm?campId=1&termId=${currentTermId()}&subjId=CSCI`,
      { signal: expect.any(AbortSignal) },
    );
  });

  it("aborts a hung GW response after 30 seconds", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    try {
      await scrapeSections("1", "202101", "CSCI");
      expect(timeout).toHaveBeenCalledWith(30_000);
      const signal = timeout.mock.results[0]?.value;
      expect(signal).toBeInstanceOf(AbortSignal);
      expect(fetchSpy).toHaveBeenCalledWith(
        "https://my.gwu.edu/mod/pws/print.cfm?campId=1&termId=202101&subjId=CSCI",
        { signal },
      );
    } finally {
      timeout.mockRestore();
    }
  });

  it("produces well-formed Section objects", async () => {
    const sections = await scrapeSections("1", "202101", "CSCI");
    const first = sections[0];
    if (!first) throw new Error("expected at least one section");
    expect(first).toMatchObject({
      department: "CSCI",
      courseID: expect.any(Number),
      courseCode: expect.any(String),
      section: expect.any(String),
      name: expect.any(String),
      credit: expect.any(String),
      instructors: expect.any(Array),
      schedule: expect.any(Array),
      startDate: expect.any(String),
      endDate: expect.any(String),
    });
    expect(first.crn).toBeGreaterThan(0);
  });

  it("throws on non-OK HTTP responses", async () => {
    fetchSpy.mockResolvedValueOnce(new Response("nope", { status: 500 }));
    await expect(scrapeSections("1", "202101", "CSCI")).rejects.toThrow(/500/);
  });
});
