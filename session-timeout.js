/* STARLINK shared inactivity session guard.
 * 15 minutes without user interaction ends the browser session across all tabs.
 */
(() => {
  'use strict';
  const IDLE_LIMIT_MS = 15 * 60 * 1000;
  const CHECK_EVERY_MS = 5000;
  const ACTIVITY_KEY = 'starlink:last-activity:v1';
  const LOGOUT_KEY = 'starlink:session-ended:v1';
  const LOGIN_PATH = 'login.html';
  let lastWrite = 0;
  let ending = false;

  const isLoginPage = /(^|\/)login\.html$/i.test(location.pathname);
  const basePath = location.pathname.includes('/portal/')
    ? location.pathname.split('/portal/')[0] + '/'
    : location.pathname.slice(0, location.pathname.lastIndexOf('/') + 1);
  const loginUrl = basePath + LOGIN_PATH;

  const authStorageKeys = () => {
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && /-auth-token$/i.test(key)) keys.push(key);
    }
    return keys;
  };

  // Visiting the login screen starts a fresh activity window after authentication.
  if (isLoginPage) {
    const refreshLoginActivity = () => {
      try {
        localStorage.setItem(ACTIVITY_KEY, String(Date.now()));
        localStorage.removeItem(LOGOUT_KEY);
      } catch (_) {}
    };
    refreshLoginActivity();
    ['pointerdown', 'pointermove', 'keydown', 'touchstart', 'wheel', 'scroll', 'click', 'input'].forEach(type => {
      window.addEventListener(type, refreshLoginActivity, { passive: true, capture: true });
    });
    return;
  }

  const hasAuthSession = () => authStorageKeys().some(key => {
    try {
      const value = JSON.parse(localStorage.getItem(key) || 'null');
      return !!(value && (value.access_token || value.currentSession?.access_token));
    } catch (_) { return false; }
  });

  const endSession = () => {
    if (ending) return;
    ending = true;
    try {
      authStorageKeys().forEach(key => localStorage.removeItem(key));
      localStorage.setItem(LOGOUT_KEY, String(Date.now()));
      localStorage.removeItem(ACTIVITY_KEY);
    } catch (_) {}
    location.replace(loginUrl + '?reason=inactive');
  };

  if (!hasAuthSession()) return;

  const readLastActivity = () => {
    const value = Number(localStorage.getItem(ACTIVITY_KEY));
    return Number.isFinite(value) && value > 0 ? value : Date.now();
  };

  let lastActivity = readLastActivity();
  if (!localStorage.getItem(ACTIVITY_KEY)) {
    try { localStorage.setItem(ACTIVITY_KEY, String(lastActivity)); } catch (_) {}
  }

  const checkIdle = () => {
    if (ending) return;
    if (!hasAuthSession()) {
      location.replace(loginUrl);
      return;
    }
    lastActivity = readLastActivity();
    if (Date.now() - lastActivity >= IDLE_LIMIT_MS) endSession();
  };

  const markActivity = () => {
    if (ending || !hasAuthSession()) return;
    const now = Date.now();
    if (now - lastWrite < 4000) return;
    lastWrite = now;
    lastActivity = now;
    try { localStorage.setItem(ACTIVITY_KEY, String(now)); } catch (_) {}
  };

  ['pointerdown', 'pointermove', 'keydown', 'touchstart', 'wheel', 'scroll', 'click', 'input'].forEach(type => {
    window.addEventListener(type, markActivity, { passive: true, capture: true });
  });
  window.addEventListener('focus', checkIdle);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) checkIdle();
  });
  window.addEventListener('storage', event => {
    if (event.key === LOGOUT_KEY && event.newValue) {
      ending = true;
      location.replace(loginUrl + '?reason=inactive');
    } else if (event.key === ACTIVITY_KEY && event.newValue) {
      lastActivity = Number(event.newValue) || lastActivity;
    } else if (event.key && /-auth-token$/i.test(event.key) && !event.newValue) {
      ending = true;
      location.replace(loginUrl);
    }
  });

  window.setInterval(checkIdle, CHECK_EVERY_MS);
  checkIdle();
})();
