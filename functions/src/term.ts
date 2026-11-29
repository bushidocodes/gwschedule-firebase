// Year + 1-digit term ID (1 = spring, 2 = summer, 3 = fall).
// GW approximate schedule, resolved in America/New_York:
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
