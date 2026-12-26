import { prepareAvatarFile } from './avatar-image.js';
import { t } from './i18n.js';

const $ = (selector) => document.querySelector(selector);
const params = new URLSearchParams(window.location.search);
const requestedMode = ['login', 'register', 'profile', 'forgot', 'reset'].includes(params.get('mode'))
  ? params.get('mode')
  : 'login';
const requestedNext = params.get('next');
const continueToBooking = requestedNext === 'booking';
const requestedBookingService = ['studio', 'remote'].includes(params.get('service'))
  ? params.get('service')
  : '';
const returnTo = ['/profil', '/mes-sessions', '/changer-mot-de-passe', '/admin'].includes(requestedNext) ? requestedNext : '';
const bookingReturnUrl = () => `/?openBooking=1${requestedBookingService ? `&service=${requestedBookingService}` : ''}`;

const elements = {
  title: $('#panel-title'),
  subtitle: $('#panel-subtitle'),
  track: $('#step-track'),
  account: $('#account-step'),
  login: $('#login-form'),
  register: $('#register-form'),
  registerPassword: $('#register-password'),
  registerConfirmPassword: $('#register-confirm-password'),
  passwordMatchError: $('#password-match-error'),
  createLink: $('#create-account-link'),
  loginLink: $('#login-link'),
  forgot: $('#forgot-form'),
  forgotLink: $('#forgot-link'),
  reset: $('#reset-form'),
  profile: $('#profile-step'),
  notice: $('#auth-notice'),
  loginButton: $('#login-form button[type="submit"]'),
  registerButton: $('#register-form button[type="submit"]'),
  profileButton: $('#profile-form button[type="submit"]')
};

const authReturn = continueToBooking
  ? `&next=booking${requestedBookingService ? `&service=${requestedBookingService}` : ''}`
  : returnTo
    ? `&next=${encodeURIComponent(returnTo)}`
    : '';
elements.createLink.href = `/auth?mode=register${authReturn}`;
elements.loginLink.href = `/auth?mode=login${authReturn}`;

// Le jeton est après le # : il n'est jamais envoyé dans les journaux du serveur.
const resetToken = new URLSearchParams(window.location.hash.slice(1)).get('token') ?? '';
if (resetToken) window.history.replaceState(null, '', '/auth?mode=reset');

let previewUrl = '';
let registrationSubmitAttempted = false;
let selectedAvatarFile = null;
let avatarPreparing = false;

async function api(url, options = {}) {
  let response;
  try {
    response = await fetch(url, {
      credentials: 'same-origin',
      cache: 'no-store',
      ...options,
      headers: {
        ...(options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
        ...options.headers
      }
    });
  } catch {
    throw new Error('Connexion impossible. Vérifie ton accès à Internet et réessaie.');
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(result?.error?.message ?? 'Une erreur est survenue.');
    error.code = result?.error?.code;
    error.retryAfter = result?.error?.details?.retryAfter;
    throw error;
  }
  return result;
}

function getAuthenticatedUser(result) {
  const user = result?.authenticated === true ? result.user : null;
  return user
    && typeof user === 'object'
    && typeof user.id === 'string'
    && user.id.length > 0
    && typeof user.email === 'string'
    && user.email.length > 0
    ? user
    : null;
}

function setNotice(message = '', isError = false) {
  elements.notice.textContent = t(message);
  elements.notice.hidden = !message;
  elements.notice.classList.toggle('is-error', isError);
}

function setBusy(button, busy, label) {
  if (!button) return;
  if (busy) {
    button.dataset.originalText = button.firstChild.textContent;
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    button.firstChild.textContent = t(label);
    return;
  }
  button.disabled = false;
  button.removeAttribute('aria-busy');
  if (button.dataset.originalText) button.firstChild.textContent = button.dataset.originalText;
}

function hideAllScreens() {
  elements.account.hidden = true;
  elements.profile.hidden = true;
  elements.track.hidden = true;
}

/** Affiche un seul formulaire du compte, avec les liens qui vont avec. */
function showAccountForm(form, title, subtitle) {
  hideAllScreens();
  elements.account.hidden = false;
  for (const candidate of [elements.login, elements.register, elements.forgot, elements.reset]) {
    candidate.hidden = candidate !== form;
  }
  elements.createLink.hidden = form !== elements.login;
  elements.forgotLink.hidden = form !== elements.login;
  elements.loginLink.hidden = form === elements.login;
  elements.loginLink.textContent = t(form === elements.register ? 'J’ai déjà un compte' : 'Retour à la connexion');
  elements.title.textContent = t(title);
  elements.subtitle.textContent = t(subtitle);
  setNotice();
}

function showStepNumber(step) {
  elements.track.hidden = false;
  document.querySelectorAll('[data-step-indicator]').forEach((indicator) => {
    const isCurrent = indicator.dataset.stepIndicator === step;
    indicator.classList.toggle('is-current', isCurrent);
    if (isCurrent) indicator.setAttribute('aria-current', 'step');
    else indicator.removeAttribute('aria-current');
  });
}

function setRegisterStep(step) {
  if (step === 'account') {
    showAccountForm(elements.register, 'Crée ton compte', 'Une adresse courriel et un mot de passe suffisent pour commencer.');
  } else {
    showProfileStep();
  }
  showStepNumber(step);
}

function showProfileStep() {
  hideAllScreens();
  elements.profile.hidden = false;
  elements.title.textContent = t('Ton profil');
  elements.subtitle.textContent = t('Void utilise ces informations pour préparer ta session.');
  setNotice();
}

function setLoginScreen() {
  showAccountForm(elements.login, 'Connexion', 'Connecte-toi pour réserver et suivre tes sessions.');
}

function clearRegistrationState() {
  sessionStorage.removeItem('gss-register-step');
}

document.querySelectorAll('.password-toggle').forEach((toggle) => {
  toggle.addEventListener('click', () => {
    const password = document.getElementById(toggle.getAttribute('aria-controls'));
    const visible = password.type === 'password';
    password.type = visible ? 'text' : 'password';
    toggle.setAttribute('aria-pressed', String(visible));
    toggle.setAttribute('aria-label', t(visible ? 'Masquer le mot de passe' : 'Afficher le mot de passe'));
    toggle.querySelector('svg').innerHTML = visible
      ? '<path d="m3 3 18 18"/><path d="M10.6 10.6a2 2 0 0 0 2.8 2.8"/><path d="M9.9 5.2A10.7 10.7 0 0 1 12 5c6.4 0 10 7 10 7a14.6 14.6 0 0 1-3.1 3.8"/><path d="M6.6 6.6C3.6 8.5 2 12 2 12s3.6 7 10 7c1 0 2-.2 2.9-.5"/>'
      : '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>';
  });
});

function validateRegistrationPasswords() {
  const password = elements.registerPassword.value;
  const confirmation = elements.registerConfirmPassword.value;
  const mismatch = confirmation !== password;
  const shouldShowError = mismatch && (confirmation.length > 0 || registrationSubmitAttempted);

  elements.passwordMatchError.textContent = t(confirmation
    ? 'Les mots de passe ne correspondent pas.'
    : 'Confirme ton mot de passe.');
  elements.passwordMatchError.hidden = !shouldShowError;
  elements.registerConfirmPassword.setAttribute('aria-invalid', String(shouldShowError));
  return !mismatch;
}

elements.registerPassword.addEventListener('input', validateRegistrationPasswords);
elements.registerConfirmPassword.addEventListener('input', validateRegistrationPasswords);

elements.login.addEventListener('submit', async (event) => {
  event.preventDefault();
  setNotice();
  setBusy(elements.loginButton, true, 'Connexion…');
  try {
    const form = new FormData(elements.login);
    await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: form.get('email'), password: form.get('password') })
    });
    window.location.assign(continueToBooking ? bookingReturnUrl() : returnTo || '/');
  } catch (error) {
    setNotice(error.message, true);
  } finally {
    setBusy(elements.loginButton, false);
  }
});

elements.register.addEventListener('submit', async (event) => {
  event.preventDefault();
  registrationSubmitAttempted = true;
  if (!validateRegistrationPasswords()) {
    elements.registerConfirmPassword.focus();
    return;
  }
  setNotice();
  setBusy(elements.registerButton, true, 'Création…');
  try {
    const form = new FormData(elements.register);
    await api('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        email: String(form.get('email')).trim().toLowerCase(),
        password: form.get('password'),
        confirmPassword: form.get('confirmPassword')
      })
    });
    sessionStorage.setItem('gss-register-step', 'profile');
    setRegisterStep('profile');
    $('#display-name').focus();
  } catch (error) {
    setNotice(error.message, true);
  } finally {
    setBusy(elements.registerButton, false);
  }
});

const avatarFile = $('#avatar-file');
const avatarPreview = $('#avatar-preview');
const avatarChoices = [...document.querySelectorAll('input[name="avatarChoice"]')];
let selectedAvatarChoice = avatarChoices.find((choice) => choice.checked) ?? avatarChoices[0];

function showAvatarChoice(choice) {
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = '';
  selectedAvatarFile = null;
  avatarFile.value = '';
  selectedAvatarChoice = choice;
  choice.checked = true;
  avatarPreview.src = choice.parentElement.querySelector('img').src;
}

function populateProfileForm(user) {
  $('#display-name').value = user.displayName ?? '';
  $('#artist-name').value = user.artistName ?? '';
  $('#phone').value = user.phone ?? '';
  document.querySelectorAll('input[name="preferences"]').forEach((input) => {
    input.checked = user.preferences?.includes(input.value) ?? false;
  });

  const matchingChoice = avatarChoices.find((choice) => user.avatarUrl?.endsWith(`/${choice.value}.svg`));
  if (matchingChoice) {
    showAvatarChoice(matchingChoice);
  } else {
    avatarChoices.forEach((choice) => { choice.checked = false; });
    selectedAvatarChoice = avatarChoices[0];
    selectedAvatarFile = null;
    avatarFile.value = '';
    avatarPreview.src = user.avatarUrl || '/avatars/orbit.svg';
  }
}

avatarChoices.forEach((choice) => {
  choice.addEventListener('change', () => {
    if (choice.checked) showAvatarChoice(choice);
  });
});

avatarFile.addEventListener('change', async () => {
  const file = avatarFile.files?.[0];
  if (!file) return;
  if (file.size > 5 * 1024 * 1024) {
    showAvatarChoice(selectedAvatarChoice);
    setNotice('L’image dépasse 5 Mo. Choisis un fichier plus léger.', true);
    return;
  }
  avatarPreparing = true;
  avatarFile.disabled = true;
  elements.profileButton.disabled = true;
  setNotice();
  try {
    selectedAvatarFile = await prepareAvatarFile(file);
  } catch (error) {
    avatarFile.value = '';
    selectedAvatarFile = null;
    setNotice(error.message, true);
    return;
  } finally {
    avatarPreparing = false;
    avatarFile.disabled = false;
    elements.profileButton.disabled = false;
  }
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = URL.createObjectURL(selectedAvatarFile);
  avatarPreview.src = previewUrl;
  avatarChoices.forEach((choice) => {
    choice.checked = false;
  });
  setNotice();
});

elements.forgot.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = elements.forgot.querySelector('button[type="submit"]');
  setNotice();
  setBusy(button, true, 'Envoi…');
  try {
    await api('/api/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email: new FormData(elements.forgot).get('email') })
    });
    elements.forgot.hidden = true;
    setNotice('Si un compte existe avec cette adresse, le lien vient de partir. Regarde aussi tes courriels indésirables.');
  } catch (error) {
    setNotice(error.message, true);
  } finally {
    setBusy(button, false);
  }
});

elements.reset.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = elements.reset.querySelector('button[type="submit"]');
  const form = new FormData(elements.reset);
  if (form.get('password') !== form.get('confirmPassword')) {
    setNotice('Les mots de passe ne correspondent pas.', true);
    return;
  }
  setNotice();
  setBusy(button, true, 'Enregistrement…');
  try {
    await api('/api/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify({ token: resetToken, password: form.get('password'), confirmPassword: form.get('confirmPassword') })
    });
    setLoginScreen();
    setNotice('Ton mot de passe est changé. Connecte-toi avec le nouveau.');
  } catch (error) {
    setNotice(error.message, true);
  } finally {
    setBusy(button, false);
  }
});

elements.profile.addEventListener('submit', async (event) => {
  if (event.target.id !== 'profile-form') return;
  event.preventDefault();
  if (avatarPreparing) {
    setNotice('Patiente un instant avant de continuer.', true);
    return;
  }
  setNotice();
  setBusy(elements.profileButton, true, 'Enregistrement…');
  try {
    const data = new FormData(event.target);
    if (selectedAvatarFile) data.set('avatar', selectedAvatarFile);
    else data.delete('avatar');
    await api('/api/profile/setup', { method: 'POST', body: data });
    clearRegistrationState();
    if (continueToBooking) {
      window.location.assign(bookingReturnUrl());
    } else {
      window.location.assign(returnTo || '/');
    }
  } catch (error) {
    setNotice(error.message, true);
  } finally {
    setBusy(elements.profileButton, false);
  }
});

async function initialize() {
  if (requestedMode === 'forgot') {
    showAccountForm(elements.forgot, 'Mot de passe oublié', 'Entre ton adresse courriel. Tu recevras un lien pour choisir un nouveau mot de passe.');
    return;
  }
  if (requestedMode === 'reset') {
    showAccountForm(elements.reset, 'Nouveau mot de passe', 'Choisis ton nouveau mot de passe.');
    return;
  }

  if (requestedMode === 'login') {
    setLoginScreen();
    try {
      const result = await api('/api/auth/me');
      const user = getAuthenticatedUser(result);
      if (user && continueToBooking) {
        window.location.replace(user?.profileSetupCompleted
          ? bookingReturnUrl()
          : `/auth?mode=profile&next=booking${requestedBookingService ? `&service=${requestedBookingService}` : ''}`);
      } else if (user && returnTo) {
        window.location.replace(returnTo);
      } else if (user) {
        window.location.replace('/');
      }
    } catch (error) {
      setNotice(error.message, true);
    }
    return;
  }

  if (requestedMode === 'profile') {
    hideAllScreens();
    elements.subtitle.textContent = t('Vérification de ta session…');
    try {
      const result = await api('/api/auth/me');
      const user = getAuthenticatedUser(result);
      if (!user) {
        window.location.replace('/auth?mode=login');
        return;
      }
      if (params.get('tab') === 'sessions') {
        window.location.replace('/sessions');
        return;
      }
      if (!user.profileSetupCompleted) {
        populateProfileForm(user);
        showProfileStep();
      } else if (continueToBooking) {
        window.location.replace(bookingReturnUrl());
      } else {
        window.location.replace('/');
      }
    } catch (error) {
      setLoginScreen();
      setNotice(error.message, true);
    }
    return;
  }

  if (sessionStorage.getItem('gss-register-step') === 'profile') {
    try {
      const result = await api('/api/auth/me');
      if (getAuthenticatedUser(result)) {
        setRegisterStep('profile');
        return;
      }
    } catch (error) {
      setNotice(error.message, true);
    }
    clearRegistrationState();
    setRegisterStep('account');
    return;
  }
  setRegisterStep('account');
}

initialize();
