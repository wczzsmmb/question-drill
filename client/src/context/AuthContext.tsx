import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ApiError, api } from '../api/client';

/**
 * 登录状态。
 *
 * 服务端所有 /api 都要带会话 Cookie，所以这里只做两件事：
 * 1. 启动时问一次 /auth/me，决定渲染登录页还是应用
 * 2. 任何接口回 401 时（会话过期、被禁用、服务端清过库），退回登录页
 *
 * 账号只能由管理员在服务器上用 CLI 手动建，没有注册入口。
 */

export interface AuthUser {
  id: number;
  username: string;
  displayName: string;
  role: 'admin' | 'member';
  disabled: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}

interface AuthContextValue {
  user: AuthUser | null;
  /** loading = 还不知道登没登录 */
  status: 'loading' | 'in' | 'out';
  users: AuthUser[];
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  changePassword: (current: string, next: string) => Promise<void>;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/** 登录/退出后广播：清缓存、重新拉设置，避免上一个人的数据留在内存里 */
export const AUTH_CHANGED = 'kaoyan:auth-changed';
/** 任何接口 401 时由 api 层广播 */
export const UNAUTHORIZED = 'kaoyan:unauthorized';

function broadcast(name: string) {
  window.dispatchEvent(new Event(name));
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [status, setStatus] = useState<'loading' | 'in' | 'out'>('loading');

  const load = useCallback(async (attempt = 0) => {
    try {
      const result = await api.get<{ user: AuthUser; users?: AuthUser[] }>('/auth/me');
      setUser(result.user);
      setUsers(result.users ?? []);
      setStatus('in');
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        setUser(null);
        setUsers([]);
        setStatus('out');
        return;
      }
      // 网络抖动（地铁里、刚切回前台）不是退出登录：退避重试几次再认输
      if (attempt < 3) {
        window.setTimeout(() => void load(attempt + 1), 600 * (attempt + 1));
        return;
      }
      setStatus(user ? 'in' : 'out');
    }
  }, [user]);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onUnauthorized = () => {
      setUser(null);
      setStatus('out');
    };
    window.addEventListener(UNAUTHORIZED, onUnauthorized);
    return () => window.removeEventListener(UNAUTHORIZED, onUnauthorized);
  }, []);

  const login = useCallback(async (username: string, password: string) => {
    const result = await api.post<{ user: AuthUser }>('/auth/login', { username, password });
    setUser(result.user);
    setStatus('in');
    broadcast(AUTH_CHANGED);
    // 登录后补一次名单（管理员需要）
    api
      .get<{ user: AuthUser; users?: AuthUser[] }>('/auth/me')
      .then((me) => setUsers(me.users ?? []))
      .catch(() => undefined);
  }, []);

  const logout = useCallback(async () => {
    try {
      await api.post('/auth/logout');
    } finally {
      setUser(null);
      setUsers([]);
      setStatus('out');
      broadcast(AUTH_CHANGED);
    }
  }, []);

  const changePassword = useCallback(async (current: string, next: string) => {
    // 服务端只踢其它设备，这台继续登录，所以这里不用重建会话
    await api.post('/auth/password', { current, next });
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ user, status, users, login, logout, changePassword, refresh: load }),
    [user, status, users, login, logout, changePassword, load],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth 必须在 AuthProvider 里使用');
  return value;
}
