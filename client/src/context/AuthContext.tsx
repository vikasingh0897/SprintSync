'use client';

import React, { createContext, useContext, useState, useEffect, useCallback, ReactNode } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { getApiUrl } from '../lib/api';
import { joinUserRoom, resetSocket } from '../lib/socket';

interface User {
  id: string;
  email: string;
  name: string;
  role?: string;
  department?: string;
}

interface AuthContextType {
  user: User | null;
  token: string | null;
  login: (email: string, password: string) => Promise<{ success: boolean; error?: string }>;
  register: (name: string, email: string, password: string, department?: string) => Promise<{ success: boolean; error?: string }>;
  setAuthSession: (token: string, user: User) => void;
  updateUser: (partial: Partial<User>) => void;
  logout: () => void;
  isLoading: boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

function applySavedAppearance() {
  try {
    const savedTheme = localStorage.getItem('ss_theme') ?? 'dark';
    let savedAccent = localStorage.getItem('ss_accent') ?? 'indigo';
    if (savedAccent.startsWith('#')) savedAccent = 'indigo';

    const root = document.documentElement;
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const isDark = savedTheme === 'dark' || (savedTheme === 'system' && prefersDark);

    root.classList.remove('dark', 'light', 'theme-indigo', 'theme-violet', 'theme-pink', 'theme-cyan', 'theme-emerald', 'theme-amber');
    root.classList.add(isDark ? 'dark' : 'light', `theme-${savedAccent}`);

    if (isDark) {
      root.style.setProperty('--bg-page', '#0c0e17');
      root.style.setProperty('--bg-card', '#1d1f29');
      root.style.setProperty('--text-base', '#f1f5f9');
      root.style.setProperty('--border', 'rgba(255,255,255,0.07)');
      document.body.style.backgroundColor = '#0c0e17';
      document.body.style.color = '#f1f5f9';
    } else {
      root.style.setProperty('--bg-page', '#f1f5f9');
      root.style.setProperty('--bg-card', '#ffffff');
      root.style.setProperty('--text-base', '#0f172a');
      root.style.setProperty('--border', 'rgba(0,0,0,0.08)');
      document.body.style.backgroundColor = '#f1f5f9';
      document.body.style.color = '#0f172a';
    }
  } catch {}
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const router = useRouter();
  const pathname = usePathname();

  const clearSessionAndRedirect = useCallback(() => {
    localStorage.removeItem('ss_token');
    localStorage.removeItem('ss_user');
    setToken(null);
    setUser(null);
    resetSocket();
    router.push('/login');
  }, [router]);

  // Restore session & theme on mount
  useEffect(() => {
    applySavedAppearance();

    // Watch system theme preference changes if theme === 'system'
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const handleSystemTheme = () => {
      if (localStorage.getItem('ss_theme') === 'system') {
        applySavedAppearance();
      }
    };
    mediaQuery.addEventListener?.('change', handleSystemTheme);

    let storedToken: string | null = null;
    try {
      storedToken = localStorage.getItem('ss_token');
      const storedUser = localStorage.getItem('ss_user');
      if (storedToken && storedUser) {
        const parsedUser = JSON.parse(storedUser);
        const displayNameOverride = localStorage.getItem('ss_displayName');
        const hydratedUser =
          displayNameOverride && displayNameOverride.trim()
            ? { ...parsedUser, name: displayNameOverride.trim() }
            : parsedUser;
        setToken(storedToken);
        setUser(hydratedUser);
        joinUserRoom(hydratedUser.id);
      }
    } catch (e) {
      console.warn('Failed to parse stored user:', e);
    } finally {
      setIsLoading(false);
    }

    // Validate stored token with backend in background
    if (storedToken) {
      fetch(`${getApiUrl()}/auth/me`, {
        headers: { Authorization: `Bearer ${storedToken}` },
      })
        .then((res) => {
          if (res.status === 401) {
            clearSessionAndRedirect();
          }
        })
        .catch(() => {});
    }

    return () => {
      mediaQuery.removeEventListener?.('change', handleSystemTheme);
    };
  }, [clearSessionAndRedirect]);

  // Listen for 401 unauthorized events from fetchWithAuth
  useEffect(() => {
    const handleUnauthorized = () => {
      clearSessionAndRedirect();
    };
    window.addEventListener('ss:unauthorized', handleUnauthorized);
    return () => window.removeEventListener('ss:unauthorized', handleUnauthorized);
  }, [clearSessionAndRedirect]);

  // Route protection
  const isAuthPage = pathname === '/login' || pathname === '/signup' || pathname === '/confirm-employee';

  useEffect(() => {
    if (!isLoading) {
      if (!token && !isAuthPage) {
        router.push('/login');
      } else if (token && (pathname === '/login' || pathname === '/signup')) {
        router.push('/');
      }
    }
  }, [token, isLoading, isAuthPage, pathname, router]);

  const setAuthSession = useCallback((newToken: string, newUser: User) => {
    localStorage.setItem('ss_token', newToken);
    localStorage.setItem('ss_user', JSON.stringify(newUser));
    setToken(newToken);
    setUser(newUser);
    joinUserRoom(newUser.id);
  }, []);

  const updateUser = useCallback((partial: Partial<User>) => {
    setUser((prev) => {
      if (!prev) return prev;
      const updated = { ...prev, ...partial };
      try {
        localStorage.setItem('ss_user', JSON.stringify(updated));
      } catch {}
      return updated;
    });
  }, []);

  const login = async (email: string, password: string): Promise<{ success: boolean; error?: string }> => {
    try {
      const res = await fetch(`${getApiUrl()}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), password }),
      });

      const data = await res.json().catch(() => ({}));

      if (!res.ok || !data.success || !data.token) {
        return { success: false, error: data.message || 'Invalid email or password.' };
      }

      setAuthSession(data.token, data.user);
      router.push('/');
      return { success: true };
    } catch {
      return { success: false, error: 'Could not connect to backend server. Make sure it is running.' };
    }
  };

  const register = async (name: string, email: string, password: string, department?: string): Promise<{ success: boolean; error?: string }> => {
    try {
      const res = await fetch(`${getApiUrl()}/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), email: email.trim(), password, department }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success || !data.token) {
        return { success: false, error: data.message || 'Registration failed.' };
      }

      setAuthSession(data.token, data.user);
      router.push('/');
      return { success: true };
    } catch {
      return { success: false, error: 'Could not connect to backend server.' };
    }
  };

  const logout = () => {
    clearSessionAndRedirect();
  };

  const shouldBlockProtectedRoute = !isLoading && !token && !isAuthPage;

  return (
    <AuthContext.Provider value={{ user, token, login, register, setAuthSession, updateUser, logout, isLoading }}>
      {isLoading || shouldBlockProtectedRoute ? (
        <div className="min-h-screen flex items-center justify-center bg-[#0c0e17] text-gray-400 text-sm">
          <div className="flex flex-col items-center gap-3">
            <div className="w-7 h-7 border-2 border-indigo-500/30 border-t-indigo-500 rounded-full animate-spin" />
            <span>Loading SprintSync...</span>
          </div>
        </div>
      ) : (
        children
      )}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within an AuthProvider');
  return context;
}
