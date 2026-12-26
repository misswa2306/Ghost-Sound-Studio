import nodemailer from 'nodemailer';
import { studioSettings } from './studio-settings.mjs';

const dateOptions = { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' };
const frenchDate = new Intl.DateTimeFormat('fr-CA', dateOptions);
const englishDate = new Intl.DateTimeFormat('en-CA', dateOptions);

function describeBooking(booking) {
  if (booking.type === 'remote_mix') return `Mix à distance, ${booking.totalPrice} $`;
  const date = frenchDate.format(new Date(`${booking.date}T12:00:00.000Z`));
  return `Session studio, ${date} à ${booking.startTime}, ${booking.durationHours} h, ${booking.totalPrice} $`;
}

function describeBookingInEnglish(booking) {
  if (booking.type === 'remote_mix') return `Remote mix, $${booking.totalPrice}`;
  const date = englishDate.format(new Date(`${booking.date}T12:00:00.000Z`));
  return `Studio session, ${date} at ${booking.startTime}, ${booking.durationHours} h, $${booking.totalPrice}`;
}

// La langue du client n'est pas enregistrée : ses courriels sont en français, puis en anglais.
const bilingual = (french, english) => [...french, '', '-----', '', ...english];

const statusMessages = {
  confirmed: {
    subject: 'Ta réservation est confirmée / Your booking is confirmed',
    french: 'Bonne nouvelle, ta réservation est confirmée.',
    english: 'Good news, your booking is confirmed.'
  },
  rejected: {
    subject: 'Ta demande n’a pas été acceptée / Your request was declined',
    french: 'Ta demande n’a pas pu être acceptée. Tu peux choisir un autre moment sur le site.',
    english: 'Your request couldn’t be accepted. You can pick another time on the site.'
  },
  cancelled: {
    subject: 'Ta réservation est annulée / Your booking is cancelled',
    french: 'Ta réservation a été annulée.',
    english: 'Your booking was cancelled.'
  },
  completed: {
    subject: 'Merci pour ta session / Thanks for your session',
    french: 'Ta session est terminée. Merci d’être passé au studio.',
    english: 'Your session is complete. Thanks for coming to the studio.'
  }
};

/**
 * Courriels du site. Sans réglages SMTP, `enabled` vaut false et rien n'est envoyé.
 * Un courriel qui échoue est journalisé, mais ne fait jamais échouer une réservation.
 */
export class Mailer {
  constructor({ transport, from, studioRecipients = [], siteUrl }) {
    this.transport = transport;
    this.from = from;
    this.studioRecipients = studioRecipients;
    this.siteUrl = siteUrl;
    this.enabled = Boolean(transport);
  }

  async send(to, subject, lines) {
    const recipients = [to].flat().filter(Boolean);
    if (!this.enabled || !recipients.length) return false;
    try {
      await this.transport.sendMail({
        from: this.from,
        to: recipients,
        subject,
        text: [...lines, '', studioSettings.name, studioSettings.address].join('\n')
      });
      return true;
    } catch (error) {
      console.error('Courriel non envoyé :', error.message);
      return false;
    }
  }

  async bookingRequested(booking, client) {
    const summary = describeBooking(booking);
    const name = client.artistName || client.displayName || client.email;
    await Promise.all([
      this.send(client.email, 'Ta demande est bien reçue / We got your request', bilingual([
        `Salut ${name},`, '',
        'Ta demande est bien reçue. Tu recevras un courriel dès que Void y aura répondu.', '',
        summary, '',
        `Suivre ta demande : ${this.siteUrl}/mes-sessions`
      ], [
        `Hi ${name},`, '',
        'We got your request. You’ll get an email as soon as Void answers it.', '',
        describeBookingInEnglish(booking), '',
        `Follow your request: ${this.siteUrl}/mes-sessions?lang=en`
      ])),
      this.send(this.studioRecipients, `Nouvelle demande : ${name}`, [
        summary, '',
        `Client : ${name}`,
        `Courriel : ${client.email}`,
        `Téléphone : ${client.phone || 'non renseigné'}`,
        `Notes : ${booking.notes || 'aucune'}`, '',
        `Répondre à la demande : ${this.siteUrl}/admin`
      ])
    ]);
  }

  async bookingStatusChanged(booking, client) {
    const message = statusMessages[booking.status];
    if (!message) return;
    await this.send(client.email, message.subject, bilingual([
      message.french, '', describeBooking(booking), '',
      `Voir tes sessions : ${this.siteUrl}/mes-sessions`
    ], [
      message.english, '', describeBookingInEnglish(booking), '',
      `See your sessions: ${this.siteUrl}/mes-sessions?lang=en`
    ]));
  }

  async bookingCancelledByClient(booking, client) {
    await this.send(this.studioRecipients, 'Une demande a été annulée', [
      `${client.artistName || client.displayName || client.email} a annulé sa demande.`, '', describeBooking(booking)
    ]);
  }

  async passwordReset(email, token) {
    await this.send(email, 'Choisir un nouveau mot de passe / Choose a new password', bilingual([
      'Tu as demandé un nouveau mot de passe. Ce lien est valide pendant une heure :', '',
      `${this.siteUrl}/auth?mode=reset#token=${token}`, '',
      'Si tu n’as rien demandé, ignore ce courriel. Ton mot de passe ne change pas.'
    ], [
      'You asked for a new password. This link works for one hour:', '',
      `${this.siteUrl}/auth?mode=reset&lang=en#token=${token}`, '',
      'If you didn’t ask for this, ignore this email. Your password stays the same.'
    ]));
  }
}

export function createMailer(config) {
  const transport = config.mailEnabled
    ? nodemailer.createTransport({
      host: config.SMTP_HOST,
      port: config.SMTP_PORT,
      secure: config.SMTP_PORT === 465,
      requireTLS: config.SMTP_PORT !== 465,
      auth: { user: config.SMTP_USER, pass: config.SMTP_PASSWORD },
      connectionTimeout: 8000,
      greetingTimeout: 8000,
      socketTimeout: 10_000
    })
    : null;
  return new Mailer({
    transport,
    from: config.MAIL_FROM || config.SMTP_USER,
    studioRecipients: config.STUDIO_EMAIL ? [config.STUDIO_EMAIL] : config.adminEmails,
    siteUrl: config.siteUrl
  });
}
