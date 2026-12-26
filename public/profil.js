import { prepareAvatarFile } from './avatar-image.js';

const form = document.querySelector('#profile-form');
const notice = document.querySelector('#profile-notice');
const avatarFile = document.querySelector('#avatar-file');
const avatarPreview = document.querySelector('#avatar-preview');
const avatarChoices = [...document.querySelectorAll('input[name="avatarChoice"]')];
let previewUrl = '';
let selectedAvatarFile = null;
let avatarPreparing = false;

function showNotice(text, isError = false) {
  notice.textContent = text;
  notice.classList.toggle('is-error', isError);
  notice.hidden = !text;
}

function selectAvatar(choice) {
  avatarChoices.forEach((radio) => { radio.checked = radio === choice; });
  avatarFile.value = '';
  selectedAvatarFile = null;
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = '';
  avatarPreview.src = `/avatars/${choice.value}.svg`;
}

avatarChoices.forEach((choice) => {
  choice.addEventListener('change', () => {
    if (choice.checked) selectAvatar(choice);
  });
});

avatarFile.addEventListener('change', async () => {
  const file = avatarFile.files?.[0];
  if (!file) return;
  if (file.size > 5 * 1024 * 1024) {
    avatarFile.value = '';
    showNotice('L’image dépasse 5 Mo. Choisis un fichier plus léger.', true);
    return;
  }
  const button = form.querySelector('button[type="submit"]');
  avatarPreparing = true;
  avatarFile.disabled = true;
  button.disabled = true;
  showNotice();
  try {
    selectedAvatarFile = await prepareAvatarFile(file);
  } catch (error) {
    avatarFile.value = '';
    selectedAvatarFile = null;
    showNotice(error.message, true);
    return;
  } finally {
    avatarPreparing = false;
    avatarFile.disabled = false;
    button.disabled = false;
  }
  avatarChoices.forEach((choice) => { choice.checked = false; });
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = URL.createObjectURL(selectedAvatarFile);
  avatarPreview.src = previewUrl;
  showNotice();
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
    const matchingChoice = avatarChoices.find((choice) => user.avatarUrl?.endsWith(`/${choice.value}.svg`));
    if (matchingChoice) matchingChoice.checked = true;
    avatarPreview.src = typeof user.avatarUrl === 'string'
      && (user.avatarUrl.startsWith('/avatars/') || user.avatarUrl.startsWith('/uploads/avatars/')
        || user.avatarUrl.startsWith('data:image/webp;base64,'))
      ? user.avatarUrl
      : '/avatars/orbit.svg';
    form.hidden = false;
    showNotice();
  } catch (error) {
    showNotice(error.message || 'Impossible de charger ton profil.', true);
  }
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (avatarPreparing) {
    showNotice('Patiente un instant avant de continuer.', true);
    return;
  }
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  showNotice();
  const data = new FormData(form);
  if (selectedAvatarFile) data.set('avatar', selectedAvatarFile);
  else data.delete('avatar');
  try {
    const response = await fetch('/api/profile/setup', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
      body: data
    });
    const result = await response.json();
    if (response.status === 401) {
      window.location.replace('/auth?mode=login');
      return;
    }
    if (!response.ok) throw new Error(result?.error?.message ?? 'Impossible d’enregistrer ton profil.');
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = '';
    avatarPreview.src = result.user.avatarUrl;
    showNotice('Profil enregistré.');
  } catch (error) {
    showNotice(error.message || 'Impossible d’enregistrer ton profil.', true);
  } finally {
    button.disabled = false;
  }
});

loadProfile();
