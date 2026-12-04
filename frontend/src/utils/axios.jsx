import axios from 'axios';
// config
import { HOST_API_KEY } from '../config';
import { setSession } from '../auth/utils';
import { PATH_AUTH } from '../routes/paths';
 
// ----------------------------------------------------------------------

// A navigate function reference that React Router sets on app boot.
// Using this avoids window.location.href (which causes a full page reload).
let navigateFn = null;
export const setNavigator = (fn) => { navigateFn = fn; };
const softRedirect = (path) => {
  if (navigateFn) {
    navigateFn(path, { replace: true });
  } else {
    // Fallback: only used if React hasn't mounted yet
    window.location.replace(path);
  }
};

// ----------------------------------------------------------------------
 
const axiosInstance = axios.create({ baseURL: HOST_API_KEY, withCredentials: true });
const isAuthorizationRequest = (config) => config?.url?.startsWith('/authorization/');

let onSessionExpired;
let pendingRefresh;

export const setSessionExpiredHandler = (handler) => {
  onSessionExpired = handler;
};

export const refreshCookieSession = () => {
  if (!pendingRefresh) {
    pendingRefresh = axiosInstance.post('/authorization/refresh')
      .then(({ data }) => {
        if (data?.success === false || data?.data?.authenticated === false) {
          throw new Error('Session refresh failed');
        }
        return data?.data;
      })
      .finally(() => {
        pendingRefresh = null;
      });
  }
  return pendingRefresh;
};

axiosInstance.interceptors.request.use((config) => {
  if (isAuthorizationRequest(config)) {
    config.headers.delete('Authorization');
    return config;
  }

  const token = localStorage.getItem('accessToken');
  if (token && token !== 'undefined' && token !== 'null') {
    config.headers.Authorization = `Bearer ${token.trim()}`;
  }
  return config;
});

axiosInstance.interceptors.response.use(
  (response) => response,
  async (error) => {
    const { config, response } = error;
    const invalidToken = response?.status === 401 || response?.data?.error === 'Invalid or expired token';
    const hasLegacyToken = Boolean(localStorage.getItem('accessToken'));

    if (!isAuthorizationRequest(config) && (invalidToken || (hasLegacyToken && response?.status === 403))) {
      if (config && !config._retry && !hasLegacyToken) {
        config._retry = true;
        try {
          await refreshCookieSession();
          return axiosInstance(config);
        } catch {
          // The refresh endpoint rejected the session.
        }
      }

      setSession(null);
      onSessionExpired?.();
      if (!window.location.pathname.includes(PATH_AUTH.login)) {
        softRedirect(PATH_AUTH.login);
      }
    }

    return Promise.reject(response?.data || 'Something went wrong');
  }
);

export default axiosInstance;
