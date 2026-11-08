import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { api, tokens } from "../api/client";
import type { Session, User } from "../api/types";

interface AuthValue {
  user: User | null;
  loading: boolean;
  signIn: (username: string, password: string) => Promise<User>;
  signOut: () => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  reload: () => Promise<void>;
}

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    if (!tokens.access()) {
      setUser(null);
      setLoading(false);
      return;
    }
    try {
      setUser(await api<User>("/auth/me"));
    } catch {
      // An expired session is not an error worth showing: it is a sign-in screen.
      tokens.clear();
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const value = useMemo<AuthValue>(
    () => ({
      user,
      loading,
      async signIn(username, password) {
        const session = await api<Session>("/auth/login", {
          method: "POST",
          body: { username, password, deviceLabel: navigator.userAgent.slice(0, 80) },
        });
        tokens.set(session);
        setUser(session.user);
        return session.user;
      },
      async signOut() {
        try {
          await api("/auth/logout", { method: "POST", body: { refreshToken: tokens.refresh() } });
        } finally {
          tokens.clear();
          setUser(null);
        }
      },
      async changePassword(currentPassword, newPassword) {
        const session = await api<Session>("/auth/change-password", {
          method: "POST",
          body: { currentPassword, newPassword },
        });
        tokens.set(session);
        setUser(session.user);
      },
      reload,
    }),
    [user, loading, reload],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside AuthProvider");
  return value;
}
