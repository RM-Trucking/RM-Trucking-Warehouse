import PropTypes from 'prop-types';
import { jwtDecode } from "jwt-decode";
import { createContext, useEffect, useReducer, useCallback } from 'react';
// utils
import axios, { refreshCookieSession, setSessionExpiredHandler } from '../utils/axios';
//
import { isValidToken, setSession } from './utils';

// ----------------------------------------------------------------------

// NOTE:
// We only build demo at basic level.
// Customer will need to do some extra handling yourself if you want to extend the logic and other features...

// ----------------------------------------------------------------------

const PASSWORD_RESET_REQUIRED = 'firstLoginPasswordResetRequired';

const initialState = {
  isInitialized: false,
  isAuthenticated: false,
  requiresPasswordReset: false,
  firstLoginResetToken: null,
  user: null,
};

const reducer = (state, action) => {
  if (action.type === 'INITIAL') {
    return {
      isInitialized: true,
      isAuthenticated: action.payload.isAuthenticated,
      requiresPasswordReset: action.payload.requiresPasswordReset ?? false,
      firstLoginResetToken: action.payload.firstLoginResetToken ?? null,
      user: action.payload.user,
    };
  }
  if (action.type === 'LOGIN') {
    return {
      ...state,
      isAuthenticated: !action.payload.requiresPasswordReset,
      requiresPasswordReset: action.payload.requiresPasswordReset,
      firstLoginResetToken: action.payload.firstLoginResetToken,
      user: action.payload.user,
    };
  }
  if (action.type === 'REGISTER') {
    return {
      ...state,
      isAuthenticated: true,
      requiresPasswordReset: false,
      firstLoginResetToken: null,
      user: action.payload.user,
    };
  }
  if (action.type === 'LOGOUT') {
    return {
      ...state,
      isAuthenticated: false,
      requiresPasswordReset: false,
      firstLoginResetToken: null,
      user: null,
    };
  }

  return state;
};

// ----------------------------------------------------------------------

export const AuthContext = createContext(null);

// ----------------------------------------------------------------------

AuthProvider.propTypes = {
  children: PropTypes.node,
};

export function AuthProvider({ children }) {
  const [state, dispatch] = useReducer(reducer, initialState);

  const initialize = useCallback(async () => {
    try {
      const accessToken = typeof window !== 'undefined' ? localStorage.getItem('accessToken') : '';
      let user = null;
      let requiresPasswordReset = false;
      let firstLoginResetToken = null;
      if (accessToken && isValidToken(accessToken)) {
        setSession(accessToken);
        user = jwtDecode(accessToken);
      } else {
        setSession(null);
        const session = await refreshCookieSession();
        requiresPasswordReset = session?.firstLogin === 'Y' ||
          (session?.firstLogin !== 'N' && localStorage.getItem(PASSWORD_RESET_REQUIRED) === 'true');
        if (requiresPasswordReset) firstLoginResetToken = session?.resetToken ?? null;
      }
      dispatch({ type: 'INITIAL', payload: { isAuthenticated: !requiresPasswordReset, requiresPasswordReset, firstLoginResetToken, user } });
    } catch {
      dispatch({
        type: 'INITIAL',
        payload: {
          isAuthenticated: false,
          user: null,
        },
      });
    }
  }, []);

  useEffect(() => {
    setSessionExpiredHandler(() => dispatch({ type: 'LOGOUT' }));
    initialize();
    return () => setSessionExpiredHandler(null);
  }, [initialize]);

  // LOGIN
  const login = async (email, password) => {
    const response = await axios.post('/authorization/login', {
      identifier: email,
      password,
    });
    if (response.data?.success !== true || response.data?.data?.authenticated !== true) {
      const message = response.data?.message;
      throw new Error(typeof message === 'string' ? message : '');
    }

    setSession(null);
    const requiresPasswordReset = response.data.data.firstLogin === 'Y';
    if (requiresPasswordReset) {
      localStorage.setItem(PASSWORD_RESET_REQUIRED, 'true');
    } else {
      localStorage.removeItem(PASSWORD_RESET_REQUIRED);
    }
    dispatch({
      type: 'LOGIN',
      payload: {
        requiresPasswordReset,
        firstLoginResetToken: requiresPasswordReset ? response.data.data.resetToken ?? null : null,
        user: null,
      },
    });
  };

  // REGISTER
  const register = async (email, password, firstName, lastName) => {
    const response = await axios.post('/api/account/register', {
      email,
      password,
      firstName,
      lastName,
    });
    const { accessToken, user } = response.data;

    localStorage.setItem('accessToken', accessToken);

    dispatch({
      type: 'REGISTER',
      payload: {
        user,
      },
    });
  };

  // LOGOUT
  const logout = async () => {
    if (!localStorage.getItem('accessToken')) {
      const response = await axios.post('/authorization/logout');
      if (response.data?.success === false) {
        throw new Error('Logout failed');
      }
    }
    setSession(null);
    localStorage.removeItem(PASSWORD_RESET_REQUIRED);
    dispatch({
      type: 'LOGOUT',
    });
  };

  return (
    <AuthContext.Provider
      value={{
        ...state,
        method: 'jwt',
        login,
        logout,
        register,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}
