import axios from 'axios';

export const TOKEN_KEY = 'collabryx_token';
export const USER_ID_KEY = 'collabryx_userId';
export const USER_NAME_KEY = 'collabryx_name';
export const USER_EMAIL_KEY = 'collabryx_email';

/** Single place that clears client-side auth state, so logout can't drift between callers. */
export const clearSession = () => {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_ID_KEY);
  localStorage.removeItem(USER_NAME_KEY);
  localStorage.removeItem(USER_EMAIL_KEY);
};

export const getToken = () => localStorage.getItem(TOKEN_KEY);

// Relative base URL: Nginx proxies /api to the backend in production, and the Vite dev
// server proxies it in development (see vite.config.ts). No environment switch needed here.
const api = axios.create({
  baseURL: '/api',
});

// Attach the JWT to every outgoing request.
api.interceptors.request.use((config) => {
  const token = getToken();
  if (token && config.headers) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

/**
 * Tokens expire after a day, and nothing was watching for that. An expired token left the
 * app in a broken half-authenticated state: the route guards only check that a token
 * string exists, so the user stayed on /dashboard while every request 401'd.
 * Treat a 401 as "the session is over" and send them back to login.
 */
api.interceptors.response.use(
  (response) => response,
  (error) => {
    const status = error?.response?.status;
    const isAuthAttempt = error?.config?.url?.includes('/auth/login') ||
                          error?.config?.url?.includes('/auth/signup');

    // Don't redirect on a failed login — that 401 means "wrong password", not "expired".
    if (status === 401 && !isAuthAttempt) {
      clearSession();
      if (window.location.pathname !== '/login') {
        window.location.replace('/login');
      }
    }
    return Promise.reject(error);
  }
);

export default api;
