// Display helpers. The household timezone becomes configurable in a later
// phase; Singapore is the default for now.
const DEFAULT_TIME_ZONE = "Asia/Singapore";

export function formatDateTime(value: string | Date, timeZone = DEFAULT_TIME_ZONE) {
  return new Intl.DateTimeFormat("en-SG", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone,
  }).format(new Date(value));
}

export function formatDate(value: string | Date, timeZone = DEFAULT_TIME_ZONE) {
  return new Intl.DateTimeFormat("en-SG", { day: "numeric", month: "short", year: "numeric", timeZone }).format(
    new Date(value),
  );
}
