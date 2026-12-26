import { google } from 'googleapis';
import { studioSettings } from './studio-settings.mjs';
import { addCalendarDays, STUDIO_TIME_ZONE, zonedDateTimeToUtc } from './time-zone.mjs';

const GOOGLE_CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar';
const SEARCH_MARGIN_MS = 12 * 60 * 60 * 1000;

function eventBoundary(value) {
  const date = value?.dateTime
    ? new Date(value.dateTime)
    : value?.date
      ? zonedDateTimeToUtc(value.date, '00:00')
      : null;
  if (!date || Number.isNaN(date.valueOf())) {
    throw new Error('Google Calendar a retourné un événement sans date valide.');
  }
  return date;
}

function googleStatus(error) {
  return error?.code ?? error?.status ?? error?.response?.status;
}

function eventIdForBooking(bookingId) {
  return `gss${bookingId.replaceAll('-', '').toLowerCase()}`;
}

function endDateAndTime(booking) {
  const [hours, minutes] = booking.start_time.split(':').map(Number);
  const totalMinutes = hours * 60 + minutes + booking.duration_hours * 60;
  const endDate = totalMinutes >= 24 * 60 ? addCalendarDays(booking.date, 1) : booking.date;
  const endMinutes = totalMinutes % (24 * 60);
  return {
    date: endDate,
    time: `${String(Math.floor(endMinutes / 60)).padStart(2, '0')}:${String(endMinutes % 60).padStart(2, '0')}`
  };
}

export class GoogleCalendarService {
  constructor({ calendarId, calendar }) {
    this.calendarId = calendarId;
    this.calendar = calendar;
    this.enabled = true;
  }

  getStudioEventId(bookingId) {
    return eventIdForBooking(bookingId);
  }

  async listBusyIntervals(date, lastDate = date) {
    const dayStart = zonedDateTimeToUtc(date, '00:00');
    const dayEnd = zonedDateTimeToUtc(addCalendarDays(lastDate, 1), '00:00');
    const events = [];
    let pageToken;

    do {
      const response = await this.calendar.events.list({
        calendarId: this.calendarId,
        timeMin: new Date(dayStart.valueOf() - SEARCH_MARGIN_MS).toISOString(),
        timeMax: new Date(dayEnd.valueOf() + SEARCH_MARGIN_MS).toISOString(),
        singleEvents: true,
        showDeleted: false,
        maxResults: 2500,
        ...(pageToken ? { pageToken } : {})
      });
      events.push(...(response.data.items ?? []));
      pageToken = response.data.nextPageToken;
    } while (pageToken);

    return events
      .filter((event) => event.status !== 'cancelled' && event.transparency !== 'transparent')
      .map((event) => ({
        eventId: event.id,
        summary: event.summary ?? '',
        start: eventBoundary(event.start),
        end: eventBoundary(event.end)
      }))
      .filter((event) => event.start < dayEnd && event.end > dayStart);
  }

  /** Vérifie que l'agenda répond et que le compte de service y a accès. */
  async check() {
    await this.calendar.events.list({ calendarId: this.calendarId, maxResults: 1 });
  }

  async createStudioEvent(booking, client) {
    const eventId = eventIdForBooking(booking.id);
    const end = endDateAndTime(booking);
    const requestBody = {
      id: eventId,
      summary: `Session studio — ${client.artist_name || client.display_name || client.email}`,
      description: [
        'Service : Session studio · Rec + Mix + Master',
        `Téléphone : ${client.phone || 'Non renseigné'}`,
        `Courriel : ${client.email}`,
        `Notes : ${booking.notes || 'Aucune'}`
      ].join('\n'),
      location: studioSettings.address,
      start: {
        dateTime: zonedDateTimeToUtc(booking.date, booking.start_time).toISOString(),
        timeZone: STUDIO_TIME_ZONE
      },
      end: {
        dateTime: zonedDateTimeToUtc(end.date, end.time).toISOString(),
        timeZone: STUDIO_TIME_ZONE
      }
    };

    try {
      const response = await this.calendar.events.insert({
        calendarId: this.calendarId,
        requestBody
      });
      if (!response.data.id) throw new Error('Google Calendar n’a pas retourné d’identifiant d’événement.');
      return response.data.id;
    } catch (error) {
      if (googleStatus(error) !== 409) throw error;
      const existing = await this.calendar.events.get({ calendarId: this.calendarId, eventId });
      if (!existing.data.id) throw new Error('Impossible de retrouver l’événement Google Calendar après un conflit.');
      // Google garde l'identifiant d'un événement supprimé : il faut le rétablir, pas le recréer.
      if (existing.data.status === 'cancelled') {
        await this.calendar.events.update({
          calendarId: this.calendarId,
          eventId,
          requestBody: { ...requestBody, status: 'confirmed' }
        });
      }
      return existing.data.id;
    }
  }

  async deleteEvent(eventId) {
    try {
      await this.calendar.events.delete({ calendarId: this.calendarId, eventId });
    } catch (error) {
      if (googleStatus(error) !== 404 && googleStatus(error) !== 410) throw error;
    }
  }
}

export function createGoogleCalendarService(config, googleClient = google) {
  if (!config.googleCalendarEnabled) return null;
  const auth = new googleClient.auth.JWT(
    config.GOOGLE_SERVICE_ACCOUNT_EMAIL,
    undefined,
    config.GOOGLE_PRIVATE_KEY.replace(/^"|"$/g, '').replace(/\\n/g, '\n'),
    [GOOGLE_CALENDAR_SCOPE]
  );
  return new GoogleCalendarService({
    calendarId: config.GOOGLE_CALENDAR_ID,
    calendar: googleClient.calendar({ version: 'v3', auth })
  });
}
