import { t } from './i18n.js';

const form = document.querySelector('#password-form');
const notice = document.querySelector('#password-notice');

function showNotice(message, isError = false) {
  notice.textContent = t(message);
  notice.classList.toggle('is-error', isError);
  notice.hidden = !message;
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const data = new FormData(form);
  if (data.get('newPassword') !== data.get('confirmNewPassword')) {
    showNotice('Les nouveaux mots de passe ne correspondent pas.', true);
    form.elements.confirmNewPassword.focus();
    return;
  }

  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  showNotice('');
  try {
    const response = await fetch('/api/profile/password', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        currentPassword: data.get('currentPassword'),
        newPassword: data.get('newPassword'),
        confirmNewPassword: data.get('confirmNewPassword')
      })
    });
    const result = await response.json();
    if (response.status === 401) {
      window.location.replace('/auth?mode=login&next=%2Fchanger-mot-de-passe');
      return;
    }
    if (!response.ok) throw new Error(result?.error?.message ?? 'Impossible de changer le mot de passe.');
    form.reset();
    showNotice('Mot de passe mis à jour.');
  } catch (error) {
    showNotice(error.message || 'Impossible de changer le mot de passe.', true);
  } finally {
    button.disabled = false;
  }
});
