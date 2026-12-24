const form = document.querySelector('#profile-form');
const notice = document.querySelector('#profile-notice');
const avatarFile = document.querySelector('#avatar-file');
const avatarPreview = document.querySelector('#avatar-preview');
const avatarChoices = [...document.querySelectorAll('input[name="avatarChoice"]')];
let previewUrl = '';

function showNotice(text, isError = false) {
  notice.textContent = text;
  notice.classList.toggle('is-error', isError);
  notice.hidden = !text;
}

function selectAvatar(choice) {
  avatarChoices.forEach((radio) => { radio.checked = radio === choice; });
  avatarFile.value = '';
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = '';
  avatarPreview.src = `/avatars/${choice.value}.svg`;
}

avatarChoices.forEach((choice) => {
  choice.addEventListener('change', () => {
    if (choice.checked) selectAvatar(choice);
  });
});

avatarFile.addEventListener('change', () => {
  const file = avatarFile.files?.[0];
  if (!file) return;
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024) {
    avatarFile.value = '';
    showNotice('Choisis une image PNG, JPG ou WEBP de 5 Mo maximum.', true);
    return;
  }
  avatarChoices.forEach((choice) => { choice.checked = false; });
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = URL.createObjectURL(file);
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
      && (user.avatarUrl.startsWith('/avatars/') || user.avatarUrl.startsWith('/uploads/avatars/'))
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
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  showNotice();
  const data = new FormData(form);
  if (!avatarFile.files?.length) data.delete('avatar');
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
