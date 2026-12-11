import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { authApi, getToken, setToken, type AppConfig, type User } from './api';

interface AuthValue {
  user: User | null;
  config: AppConfig | null;
  loading: boolean;
  login: (username: string, password: string) => Promise<void>;
  register: (username: string, password: string, name: string) => Promise<void>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
  isAdmin: boolean;
  isSuper: boolean;
}

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    if (!getToken()) {
      setUser(null);
      setConfig(null);
      setLoading(false);
      return;
    }
    try {
      const data = await authApi.me();
      setUser(data.user);
      setConfig(data.config);
    } catch {
      setToken(null);
      setUser(null);
      setConfig(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const handler = () => {
      setToken(null);
      setUser(null);
      setConfig(null);
    };
    window.addEventListener('auth:unauthorized', handler);
    return () => window.removeEventListener('auth:unauthorized', handler);
  }, []);

  const login = useCallback(async (username: string, password: string) => {
    const data = await authApi.login(username, password);
    setToken(data.token);
    setUser(data.user);
    const me = await authApi.me();
    setConfig(me.config);
  }, []);

  const register = useCallback(async (username: string, password: string, name: string) => {
    const data = await authApi.register(username, password, name);
    setToken(data.token);
    setUser(data.user);
    const me = await authApi.me();
    setConfig(me.config);
  }, []);

  const logout = useCallback(async () => {
    try {
      await authApi.logout();
    } catch {
      /* ignore */
    }
    setToken(null);
    setUser(null);
    setConfig(null);
  }, []);

  const value = useMemo<AuthValue>(
    () => ({
      user,
      config,
      loading,
      login,
      register,
      logout,
      refresh,
      isAdmin: Boolean(
        user?.roles.some((role) => role === 'operator' || role === 'superadmin'),
      ),
      isSuper: Boolean(user?.roles.includes('superadmin')),
    }),
    [user, config, loading, login, register, logout, refresh],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('AuthProvider missing');
  return value;
}
