import { prepareAvatarFile } from './avatar-image.js';

const form = document.querySelector('#profile-form');
const passwordSection = document.querySelector('#password-section');
const passwordForm = document.querySelector('#password-form');
const notice = document.querySelector('#profile-notice');
const avatarEditor = document.querySelector('#avatar-editor-open');
const avatarDialog = document.querySelector('#avatar-dialog');
const avatarDialogClose = document.querySelector('#avatar-dialog-close');
const avatarDialogStatus = document.querySelector('#avatar-dialog-status');
const avatarFile = document.querySelector('#avatar-file');
const avatarPreview = document.querySelector('#avatar-preview');
const avatarChoices = [...document.querySelectorAll('[data-avatar-choice]')];
let avatarUpdating = false;
let noticeTimeout;

function showNotice(text, isError = false) {
  clearTimeout(noticeTimeout);
  notice.textContent = text;
  notice.classList.toggle('is-error', isError);
  notice.hidden = !text;
  if (text && !isError) {
    noticeTimeout = setTimeout(() => {
      notice.hidden = true;
    }, 3500);
  }
}

function setAvatarDialogStatus(text, isError = false) {
  avatarDialogStatus.textContent = text;
  avatarDialogStatus.classList.toggle('is-error', isError);
  avatarDialogStatus.hidden = !text;
}

function setCurrentAvatar(url) {
  const avatarUrl = typeof url === 'string'
    && (url.startsWith('/avatars/') || url.startsWith('/uploads/avatars/')
      || url.startsWith('data:image/webp;base64,'))
    ? url
    : '/avatars/orbit.svg';
  avatarPreview.src = avatarUrl;
  const selectedChoice = avatarChoices.find((choice) => avatarUrl.endsWith(`/${choice.dataset.avatarChoice}.svg`));
  avatarChoices.forEach((choice) => {
    choice.setAttribute('aria-pressed', String(choice === selectedChoice));
  });
}

function setAvatarUpdating(updating) {
  avatarUpdating = updating;
  avatarEditor.disabled = updating;
  avatarDialogClose.disabled = updating;
  avatarFile.disabled = updating;
  avatarChoices.forEach((choice) => { choice.disabled = updating; });
}

async function saveAvatar({ choice, file }) {
  if (avatarUpdating) return;
  setAvatarUpdating(true);
  setAvatarDialogStatus('Enregistrement…');

  try {
    let body;
    const headers = { Accept: 'application/json' };
    if (file) {
      const compressedFile = await prepareAvatarFile(file);
      body = new FormData();
      body.append('avatar', compressedFile);
    } else {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify({ avatarChoice: choice });
    }

    const response = await fetch('/api/profile/avatar', {
      method: 'POST',
      credentials: 'same-origin',
      headers,
      body
    });
    const result = await response.json();
    if (response.status === 401) {
      window.location.replace('/auth?mode=login');
      return;
    }
    if (!response.ok) throw new Error(result?.error?.message ?? 'Impossible de mettre à jour ton avatar.');

    setCurrentAvatar(result.user.avatarUrl);
    avatarFile.value = '';
    avatarDialog.close();
    setAvatarDialogStatus('');
    showNotice('Avatar mis à jour.');
  } catch (error) {
    setAvatarDialogStatus(error.message || 'Impossible de mettre à jour ton avatar.', true);
    avatarFile.value = '';
  } finally {
    setAvatarUpdating(false);
  }
}

avatarEditor.addEventListener('click', () => {
  setAvatarDialogStatus('');
  avatarDialog.showModal();
});

avatarDialogClose.addEventListener('click', () => avatarDialog.close());
avatarDialog.addEventListener('cancel', (event) => {
  if (avatarUpdating) event.preventDefault();
});
avatarDialog.addEventListener('click', (event) => {
  if (event.target === avatarDialog && !avatarUpdating) avatarDialog.close();
});
avatarChoices.forEach((choice) => {
  choice.addEventListener('click', () => {
    void saveAvatar({ choice: choice.dataset.avatarChoice });
  });
});

avatarFile.addEventListener('change', () => {
  const file = avatarFile.files?.[0];
  if (!file) return;
  if (file.size > 5 * 1024 * 1024) {
    avatarFile.value = '';
    setAvatarDialogStatus('L’image dépasse 5 Mo. Choisis un fichier plus léger.', true);
    return;
  }
  void saveAvatar({ file });
});

async function loadProfile() {
  try {
    const response = await fetch('/api/auth/me', {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' }
    });
    const result = await response.json();
    if (response.status === 401) {
      window.location.replace('/auth?mode=login');
      return;
    }
    if (!response.ok) throw new Error(result?.error?.message ?? 'Impossible de charger ton profil.');
    const user = result?.authenticated === true
      && typeof result.user?.id === 'string'
      && result.user.id.length > 0
      && typeof result.user.email === 'string'
      && result.user.email.length > 0
      ? result.user
      : null;
    if (!user) {
      window.location.replace('/auth?mode=login');
      return;
    }

    form.elements.displayName.value = user.displayName ?? '';
    form.elements.artistName.value = user.artistName ?? '';
    form.elements.phone.value = user.phone ?? '';
    form.querySelectorAll('input[name="preferences"]').forEach((input) => {
      input.checked = user.preferences?.includes(input.value) ?? false;
    });
    setCurrentAvatar(user.avatarUrl);
    avatarEditor.disabled = false;
    form.hidden = false;
    passwordSection.hidden = false;
    showNotice();
  } catch (error) {
    showNotice(error.message || 'Impossible de charger ton profil.', true);
  }
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  showNotice();
  try {
    const response = await fetch('/api/profile/setup', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
      body: new FormData(form)
    });
    const result = await response.json();
    if (response.status === 401) {
      window.location.replace('/auth?mode=login');
      return;
    }
    if (!response.ok) throw new Error(result?.error?.message ?? 'Impossible d’enregistrer ton profil.');
    setCurrentAvatar(result.user.avatarUrl);
    showNotice('Profil enregistré.');
  } catch (error) {
    showNotice(error.message || 'Impossible d’enregistrer ton profil.', true);
  } finally {
    button.disabled = false;
  }
});

passwordForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const data = new FormData(passwordForm);
  if (data.get('newPassword') !== data.get('confirmNewPassword')) {
    showNotice('Les nouveaux mots de passe ne correspondent pas.', true);
    passwordForm.elements.confirmNewPassword.focus();
    return;
  }

  const button = passwordForm.querySelector('button[type="submit"]');
  button.disabled = true;
  showNotice();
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
      window.location.replace('/auth?mode=login');
      return;
    }
    if (!response.ok) throw new Error(result?.error?.message ?? 'Impossible de changer le mot de passe.');
    passwordForm.reset();
    showNotice('Mot de passe mis à jour.');
  } catch (error) {
    showNotice(error.message || 'Impossible de changer le mot de passe.', true);
  } finally {
    button.disabled = false;
  }
});

loadProfile();
