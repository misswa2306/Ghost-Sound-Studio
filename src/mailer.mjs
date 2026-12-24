import { Resend } from 'resend';
import { EmailDeliveryError } from './errors.mjs';

export function createMailer(apiKey, fromAddress, { devOtpConsole = false } = {}) {
  if (devOtpConsole) {
    return async function logDevOtp(email, code) {
      console.info(`[DEV OTP] ${email}: ${code}`);
    };
  }

  const resend = new Resend(apiKey);

  return async function sendOtpEmail(email, code) {
    if (!fromAddress) {
      throw new EmailDeliveryError();
    }

    const { error } = await resend.emails.send({
      from: fromAddress,
      to: email,
      subject: 'Ton code de vérification V0!DM1XX',
      text: `Ton code de vérification V0!DM1XX est ${code}. Il expire dans 10 minutes.`,
      html: `<div style="font-family:Arial,sans-serif;background:#17131d;color:#ede8f2;padding:32px;border-radius:20px"><p style="color:#8bcb36;letter-spacing:.18em;text-transform:uppercase">V0!DM1XX · Ghost Sound Studio</p><h1 style="font-size:24px">Confirme ton adresse e-mail</h1><p>Entre ce code à 6 chiffres pour terminer ton inscription :</p><p style="font-size:36px;font-weight:700;letter-spacing:.3em;color:#fff">${code}</p><p>Le code expire dans 10 minutes. Si tu n’as pas demandé ce code, ignore ce message.</p></div>`
    });

    if (error) {
      throw new EmailDeliveryError();
    }
  };
}

export function createBookingStatusMailer(apiKey, fromAddress, { devEmailConsole = false } = {}) {
  if (devEmailConsole) {
    return async function logDevBookingStatus(email, booking, status) {
      console.info(`[DEV EMAIL] ${email}: réservation ${booking.id} → ${status}`);
    };
  }

  const resend = new Resend(apiKey);
  const statusLabels = {
    confirmed: 'confirmée',
    rejected: 'refusée'
  };

  return async function sendBookingStatus(email, booking, status) {
    const label = statusLabels[status];
    if (!label || !fromAddress) throw new EmailDeliveryError();

    const { error } = await resend.emails.send({
      from: fromAddress,
      to: email,
      subject: `Ta réservation Ghost Sound Studio est ${label}`,
      text: booking.type === 'studio'
        ? `Ta session studio du ${booking.date} à ${booking.startTime} est ${label}.`
        : `Ta demande de mix à distance est ${label}.`,
      html: `<p>Ta réservation Ghost Sound Studio est <strong>${label}</strong>.</p>`
    });
    if (error) throw new EmailDeliveryError();
  };
}
