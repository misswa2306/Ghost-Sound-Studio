/*
 * Réglages du studio. C'est le seul fichier à modifier pour changer
 * l'horaire, les tarifs ou l'adresse : l'accueil, le calendrier et le
 * serveur lisent tous ces valeurs.
 */
const ALL_DAY = { open: '00:00', close: '24:00' };

export const studioSettings = Object.freeze({
  name: 'Ghost Sound Studio',
  address: '243, boulevard des Laurentides, Laval (Québec) H7G 2T7',
  instagramUrl: 'https://www.instagram.com/mixedbyvoid/',

  // Ouvert 24 h sur 24. Exemple d'autre horaire : { open: '10:00', close: '22:00' },
  // ou null pour un jour fermé. « 24:00 » veut dire minuit : une session peut
  // dépasser minuit seulement si le lendemain ouvre à '00:00'.
  openingHours: Object.freeze({
    sunday: ALL_DAY,
    monday: ALL_DAY,
    tuesday: ALL_DAY,
    wednesday: ALL_DAY,
    thursday: ALL_DAY,
    friday: ALL_DAY,
    saturday: ALL_DAY
  }),

  // Une heure de début est proposée toutes les 30 minutes.
  slotMinutes: 30,
  minimumHours: 2,
  maximumHours: 10,

  // Tarifs en dollars canadiens.
  hourlyRate: 60,
  remoteMixPrice: 80
});

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

export function timeToMinutes(time) {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
}

export function minutesToTime(totalMinutes) {
  return `${String(Math.floor(totalMinutes / 60)).padStart(2, '0')}:${String(totalMinutes % 60).padStart(2, '0')}`;
}

const MIDNIGHT = 24 * 60;

/**
 * Horaire d'une date AAAA-MM-JJ, en minutes depuis minuit, ou null si le studio est fermé.
 * `close` dépasse 24 h quand le studio reste ouvert pendant la nuit suivante.
 */
export function openingHoursFor(date, settings = studioSettings) {
  const weekday = new Date(`${date}T12:00:00.000Z`).getUTCDay();
  const hours = settings.openingHours[WEEKDAYS[weekday]];
  if (!hours) return null;
  const open = timeToMinutes(hours.open);
  const close = timeToMinutes(hours.close);
  const nextDay = settings.openingHours[WEEKDAYS[(weekday + 1) % 7]];
  const staysOpen = close === MIDNIGHT && nextDay && timeToMinutes(nextDay.open) === 0;
  return { open, close: staysOpen ? MIDNIGHT + timeToMinutes(nextDay.close) : close };
}

export function publicStudioSettings(settings = studioSettings) {
  return {
    openingHours: WEEKDAYS.map((weekday) => settings.openingHours[weekday] ?? null),
    minimumHours: settings.minimumHours,
    maximumHours: settings.maximumHours,
    hourlyRate: settings.hourlyRate,
    remoteMixPrice: settings.remoteMixPrice
  };
}
