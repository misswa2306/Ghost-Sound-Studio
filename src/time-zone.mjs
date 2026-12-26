export const STUDIO_TIME_ZONE = 'America/Toronto';

const localPartsFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: STUDIO_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23'
});

function localParts(date) {
  return Object.fromEntries(
    localPartsFormatter.formatToParts(date)
      .filter((part) => part.type !== 'literal')
      .map(({ type, value }) => [type, Number(value)])
  );
}

export function addCalendarDays(date, days) {
  const parsed = new Date(`${date}T12:00:00.000Z`);
  if (Number.isNaN(parsed.valueOf())) throw new RangeError('Date invalide.');
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return parsed.toISOString().slice(0, 10);
}

export function zonedDateTimeToUtc(date, time) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const timeMatch = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  if (!match || !timeMatch) throw new RangeError('Date ou heure invalide.');

  const [, yearText, monthText, dayText] = match;
  const [, hourText, minuteText] = timeMatch;
  const desired = {
    year: Number(yearText),
    month: Number(monthText),
    day: Number(dayText),
    hour: Number(hourText),
    minute: Number(minuteText)
  };
  let candidate = Date.UTC(
    desired.year,
    desired.month - 1,
    desired.day,
    desired.hour,
    desired.minute
  );
  const normalized = new Date(candidate);
  if (
    normalized.getUTCFullYear() !== desired.year
    || normalized.getUTCMonth() + 1 !== desired.month
    || normalized.getUTCDate() !== desired.day
  ) {
    throw new RangeError('Date invalide.');
  }

  for (let attempt = 0; attempt < 4; attempt += 1) {
    const observed = localParts(new Date(candidate));
    const observedAsUtc = Date.UTC(
      observed.year,
      observed.month - 1,
      observed.day,
      observed.hour,
      observed.minute
    );
    const desiredAsUtc = Date.UTC(
      desired.year,
      desired.month - 1,
      desired.day,
      desired.hour,
      desired.minute
    );
    const adjustment = desiredAsUtc - observedAsUtc;
    if (adjustment === 0) return new Date(candidate);
    candidate += adjustment;
  }

  throw new RangeError('Cette heure n’existe pas dans le fuseau America/Toronto.');
}

export function formatDateTimeInStudioZone(value) {
  const parts = localParts(new Date(value));
  const date = [
    String(parts.year).padStart(4, '0'),
    String(parts.month).padStart(2, '0'),
    String(parts.day).padStart(2, '0')
  ].join('-');
  const time = `${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}`;
  return { date, time };
}
