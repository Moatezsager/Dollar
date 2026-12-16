const tripoliParts = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Tripoli',
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function parts(date: Date) {
  const values: Record<string, string> = {};
  for (const part of tripoliParts.formatToParts(date)) values[part.type] = part.value;
  return values;
}

/** Manual metals change rarely; a calendar label reads calmer than "22 hours ago". */
export function formatMetalLastChanged(value: string | number | Date, now: Date = new Date()): string | null {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime()) || !Number.isFinite(now.getTime())) return null;
  const p = parts(date);
  const n = parts(now);
  const day = Date.UTC(+p.year, +p.month - 1, +p.day);
  const today = Date.UTC(+n.year, +n.month - 1, +n.day);
  const time = `${p.hour}:${p.minute}`;
  if (day === today) return `آخر تغيّر: اليوم ${time}`;
  if (day === today - 86400000) return `آخر تغيّر: أمس ${time}`;
  return `آخر تغيّر: ${p.day}/${p.month}/${p.year} ${time}`;
}
