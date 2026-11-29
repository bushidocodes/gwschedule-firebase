import { beforeEach, describe, expect, it, vi } from "vitest";
import { scrapeSections, sectionDocumentId } from "../courseScraper.js";
import { scrapeEndpoints } from "../index.js";

interface StoredSection {
  id: string;
}

interface FakeDb {
  db: {
    collection: (name: string) => {
      doc: (id: string) => {
        set: (data: unknown) => Promise<void>;
        collection: (name: string) => {
          doc: (id: string) => { id: string };
          get: () => Promise<{
            docs: Array<{ id: string; ref: { id: string } }>;
          }>;
        };
      };
    };
    batch: () => {
      set: (ref: { id: string }, data: unknown) => void;
      delete: (ref: { id: string }) => void;
      commit: () => Promise<void>;
    };
  };
  termSets: unknown[];
  sets: Array<{ id: string; data: unknown }>;
  deletes: string[];
}

const dbState = vi.hoisted(() => ({
  current: null as FakeDb | null,
}));

vi.mock("firebase-admin/app", () => ({
  initializeApp: vi.fn(),
}));

vi.mock("firebase-admin/firestore", () => ({
  getFirestore: () => {
    if (!dbState.current) {
      throw new Error("firestore mock is not initialized");
    }
    return dbState.current.db;
  },
}));

vi.mock("../courseScraper.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../courseScraper.js")>();
  return {
    ...actual,
    scrapeSections: vi.fn(),
  };
});

function createDb(existingIds: string[]): FakeDb {
  const sections = new Map<string, StoredSection>(
    existingIds.map((id) => [id, { id }]),
  );
  const termSets: unknown[] = [];
  const sets: Array<{ id: string; data: unknown }> = [];
  const deletes: string[] = [];

  const sectionsCollection = () => ({
    doc(id: string) {
      return { id };
    },
    async get() {
      return {
        docs: [...sections.values()].map((doc) => ({
          id: doc.id,
          ref: { id: doc.id },
        })),
      };
    },
  });

  const db = {
    collection(name: string) {
      if (name !== "terms") {
        throw new Error(`unexpected collection ${name}`);
      }
      return {
        doc(id: string) {
          return {
            async set(data: unknown) {
              termSets.push(data);
            },
            collection(sub: string) {
              if (sub !== "sections") {
                throw new Error(`unexpected collection ${sub}`);
              }
              return sectionsCollection();
            },
            id,
          };
        },
      };
    },
    batch() {
      const ops: Array<
        | { type: "set"; id: string; data: unknown }
        | { type: "delete"; id: string }
      > = [];
      return {
        set(ref: { id: string }, data: unknown) {
          ops.push({ type: "set", id: ref.id, data });
        },
        delete(ref: { id: string }) {
          ops.push({ type: "delete", id: ref.id });
        },
        async commit() {
          for (const op of ops) {
            if (op.type === "set") {
              sets.push({ id: op.id, data: op.data });
              sections.set(op.id, { id: op.id });
            } else {
              deletes.push(op.id);
              sections.delete(op.id);
            }
          }
        },
      };
    },
  };

  return { db, termSets, sets, deletes };
}

function section(fields: { crn: number; courseCode: string; section: string }) {
  return {
    crn: fields.crn,
    department: "CSCI",
    courseID: Number.parseInt(fields.courseCode, 10),
    courseCode: fields.courseCode,
    section: fields.section,
    name: "Example",
    credit: "3",
    instructors: [] as string[],
    schedule: [],
    startDate: "01/11/26",
    endDate: "05/04/26",
  };
}

function runScrape() {
  return scrapeEndpoints.run({
    scheduleTime: "2026-11-29T12:00:00.000Z",
  });
}

describe("currentTermId", () => {
  it("uses America/New_York month boundaries, and January rolls the year", async () => {
    const { currentTermId } = await import("../index.js");
    expect(currentTermId).toEqual(expect.any(Function));

    // May is spring, June is summer, August is fall.
    expect(currentTermId(new Date("2026-05-15T16:00:00Z"))).toBe("202601");
    expect(currentTermId(new Date("2026-06-15T16:00:00Z"))).toBe("202602");
    expect(currentTermId(new Date("2026-08-15T16:00:00Z"))).toBe("202603");

    // Late evening in New York is already the next day in UTC.
    expect(currentTermId(new Date("2026-05-31T23:30:00-04:00"))).toBe("202601");
    expect(currentTermId(new Date("2026-06-01T00:30:00-04:00"))).toBe("202602");
    expect(currentTermId(new Date("2026-07-31T23:30:00-04:00"))).toBe("202602");
    expect(currentTermId(new Date("2026-08-01T00:30:00-04:00"))).toBe("202603");

    // January belongs to the new calendar year. New Year's Eve does not.
    expect(currentTermId(new Date("2025-12-31T23:30:00-05:00"))).toBe("202503");
    expect(currentTermId(new Date("2026-01-01T00:30:00-05:00"))).toBe("202601");
  });
});

describe("scrapeEndpoints", () => {
  beforeEach(() => {
    dbState.current = createDb([]);
    vi.mocked(scrapeSections).mockReset();
  });

  it("runs the schedule in America/New_York", () => {
    expect(scrapeEndpoints.__endpoint.scheduleTrigger?.timeZone).toBe(
      "America/New_York",
    );
  });

  it("chooses the term on each run, not when the module loads", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.mocked(scrapeSections).mockResolvedValue([
      section({ crn: 12906, courseCode: "1011", section: "10" }),
    ]);

    try {
      vi.setSystemTime(new Date("2026-05-31T23:30:00-04:00"));
      await runScrape();
      vi.setSystemTime(new Date("2026-06-01T00:30:00-04:00"));
      await runScrape();
    } finally {
      vi.useRealTimers();
    }

    expect(vi.mocked(scrapeSections).mock.calls.map((call) => call[1])).toEqual(
      ["202601", "202602"],
    );
  });

  it("fails an empty scrape and leaves existing sections in place", async () => {
    dbState.current = createDb(["CSCI-1011-10", "CSCI-2541-10"]);
    vi.mocked(scrapeSections).mockResolvedValue([]);

    await expect(runScrape()).rejects.toThrow(/no sections/);
    expect(dbState.current.deletes).toEqual([]);
    expect(dbState.current.sets).toEqual([]);
    expect(dbState.current.termSets).toEqual([]);
  });

  it("deletes cancelled and retired section ids after a non-empty scrape", async () => {
    const kept = section({ crn: 12906, courseCode: "1011", section: "10" });
    const writing = section({
      crn: 14844,
      courseCode: "2541W",
      section: "10",
    });
    dbState.current = createDb([
      sectionDocumentId(kept),
      "CSCI-2541-10",
      "CSCI-6221-30",
    ]);
    vi.mocked(scrapeSections).mockResolvedValue([kept, writing]);

    await runScrape();

    expect(dbState.current.sets.map((op) => op.id).sort()).toEqual(
      [sectionDocumentId(kept), sectionDocumentId(writing)].sort(),
    );
    expect(dbState.current.deletes.sort()).toEqual(
      ["CSCI-2541-10", "CSCI-6221-30"].sort(),
    );
    expect(dbState.current.termSets).toEqual([
      { term: vi.mocked(scrapeSections).mock.calls[0]?.[1] },
    ]);
  });
});
