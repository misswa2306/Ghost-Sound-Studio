import nodemailer from 'nodemailer';
import { studioSettings } from './studio-settings.mjs';

const dateFormatter = new Intl.DateTimeFormat('fr-CA', {
  weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC'
});

function describeBooking(booking) {
  if (booking.type === 'remote_mix') return `Mix à distance, ${booking.totalPrice} $`;
  const date = dateFormatter.format(new Date(`${booking.date}T12:00:00.000Z`));
  return `Session studio, ${date} à ${booking.startTime}, ${booking.durationHours} h, ${booking.totalPrice} $`;
}

const statusMessages = {
  confirmed: ['Ta réservation est confirmée', 'Bonne nouvelle, ta réservation est confirmée.'],
  rejected: ['Ta demande n’a pas pu être acceptée', 'Ta demande n’a pas pu être acceptée. Tu peux choisir un autre moment sur le site.'],
  cancelled: ['Ta réservation est annulée', 'Ta réservation a été annulée.'],
  completed: ['Merci pour ta session', 'Ta session est terminée. Merci d’être passé au studio.']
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
      this.send(client.email, 'Ta demande est bien reçue', [
        `Salut ${name},`, '',
        'Ta demande est bien reçue. Tu recevras un courriel dès qu’elle sera confirmée.', '',
        summary, '',
        `Suivre ta demande : ${this.siteUrl}/mes-sessions`
      ]),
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
    await this.send(client.email, message[0], [
      message[1], '', describeBooking(booking), '',
      `Voir tes sessions : ${this.siteUrl}/mes-sessions`
    ]);
  }

  async bookingCancelledByClient(booking, client) {
    await this.send(this.studioRecipients, 'Une demande a été annulée', [
      `${client.artistName || client.displayName || client.email} a annulé sa demande.`, '', describeBooking(booking)
    ]);
  }

  async passwordReset(email, token) {
    await this.send(email, 'Choisir un nouveau mot de passe', [
      'Tu as demandé un nouveau mot de passe. Ce lien est valide pendant une heure :', '',
      `${this.siteUrl}/auth?mode=reset#token=${token}`, '',
      'Si tu n’as rien demandé, ignore ce courriel. Ton mot de passe ne change pas.'
    ]);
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
