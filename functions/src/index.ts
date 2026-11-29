import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { scrapeSections, sectionDocumentId } from "./courseScraper.js";

initializeApp();

// Firestore batch limit is 500 operations
const FIRESTORE_BATCH_LIMIT = 500;

// Campus IDs:
// 1 = Main Campus
// 2 = Virginia Science & Technology (No SEAS)
// 3 = Off Campus
// 4 = Mount Vernon Campus (No SEAS)
// 6 = CCAS Dean's Seminars (No SEAS)
// 7 = Online Courses
// 8 = Corcoran School of the Arts and Design (No SEAS)
const CAMPUSES = ["1"] as const;
const DEPARTMENTS = ["CSCI"] as const;

// Year + 1-digit term ID (1 = spring, 2 = summer, 3 = fall).
// GW approximate schedule, resolved in America/New_York on each run:
// Spring = Jan–May, Summer = Jun–Jul, Fall = Aug–Dec.
export function currentTermId(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "numeric",
  }).formatToParts(now);
  const year = Number(parts.find((part) => part.type === "year")?.value);
  const month = Number(parts.find((part) => part.type === "month")?.value);
  const term = month <= 5 ? 1 : month <= 7 ? 2 : 3;
  return `${year}0${term}`;
}

export const scrapeEndpoints = onSchedule(
  {
    schedule: "every 24 hours",
    timeZone: "America/New_York",
    region: "us-east4",
    timeoutSeconds: 540,
    memory: "512MiB",
  },
  async () => {
    const db = getFirestore();
    // Chosen inside the handler so a warm instance picks up a new term.
    const term = currentTermId();
    const termRef = db.collection("terms").doc(term);
    const scraped: Awaited<ReturnType<typeof scrapeSections>>[] = [];

    for (const campus of CAMPUSES) {
      for (const department of DEPARTMENTS) {
        const sections = await scrapeSections(campus, term, department);
        // An empty page is a failed scrape. Leave stored sections alone so
        // Cloud Scheduler retries instead of treating the run as success.
        if (sections.length === 0) {
          throw new Error(
            `Scrape returned no sections (${campus}, ${term}, ${department})`,
          );
        }
        scraped.push(sections);
      }
    }

    await termRef.set({ term });

    const scrapedIds = new Set<string>();
    let total = 0;
    for (const sections of scraped) {
      for (let i = 0; i < sections.length; i += FIRESTORE_BATCH_LIMIT) {
        const batch = db.batch();
        for (const section of sections.slice(i, i + FIRESTORE_BATCH_LIMIT)) {
          const id = sectionDocumentId(section);
          scrapedIds.add(id);
          batch.set(termRef.collection("sections").doc(id), section);
        }
        await batch.commit();
      }
      total += sections.length;
    }

    const existing = await termRef.collection("sections").get();
    const stale = existing.docs.filter((doc) => !scrapedIds.has(doc.id));
    for (let i = 0; i < stale.length; i += FIRESTORE_BATCH_LIMIT) {
      const batch = db.batch();
      for (const doc of stale.slice(i, i + FIRESTORE_BATCH_LIMIT)) {
        batch.delete(doc.ref);
      }
      await batch.commit();
    }

    console.log(`Scraped semester: ${total} sections added.`);
  },
);
