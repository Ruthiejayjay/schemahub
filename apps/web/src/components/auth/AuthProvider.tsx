"use client";

import {
  LOGIN_MUTATION,
  LOGOUT_MUTATION,
  MY_ORGANIZATIONS_QUERY,
  REGISTER_MUTATION,
  extractGraphQLErrorMessage,
  type AuthPayload,
  type AuthUser,
  type OrgSummary,
} from "@/lib/graphql/auth";
import {
  createUrqlClient,
  refreshSessionRequest,
  setAccessToken,
  type WsConnectionStatus,
} from "@/lib/urql";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { Provider as UrqlProvider } from "urql";

export type AuthStatus = "loading" | "authenticated" | "unauthenticated";

interface AuthContextValue {
  status: AuthStatus;
  user: AuthUser | null;
  organizations: OrgSummary[];
  wsStatus: WsConnectionStatus;
  login: (input: { email: string; password: string }) => Promise<OrgSummary[]>;
  register: (input: {
    name: string;
    email: string;
    password: string;
  }) => Promise<OrgSummary[]>;
  logout: () => Promise<void>;
  refreshOrganizations: () => Promise<OrgSummary[]>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>("loading");
  const [user, setUser] = useState<AuthUser | null>(null);
  const [organizations, setOrganizations] = useState<OrgSummary[]>([]);
  const [wsStatus, setWsStatus] = useState<WsConnectionStatus>("disconnected");
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const { client, wsClient } = useMemo(
    () => createUrqlClient({ onWsStatusChange: setWsStatus }),
    [],
  );

  const clearRefreshTimer = useCallback(() => {
    if (refreshTimerRef.current) {
      clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = null;
    }
  }, []);

  const scheduleSilentRefresh = useCallback(
    (expiresInSeconds: number) => {
      clearRefreshTimer();
      // Refresh 60s before JWT expiry (minimum 15s delay)
      const delayMs = Math.max((expiresInSeconds - 60) * 1000, 15_000);
      refreshTimerRef.current = setTimeout(async () => {
        const refreshed = await refreshSessionRequest();
        if (refreshed) {
          setUser(refreshed.user);
          scheduleSilentRefresh(refreshed.expiresInSeconds);
        } else {
          setUser(null);
          setOrganizations([]);
          setStatus("unauthenticated");
        }
      }, delayMs);
    },
    [clearRefreshTimer],
  );

  const refreshOrganizations = useCallback(async (): Promise<OrgSummary[]> => {
    const res = await client
      .query<{
        myOrganizations: OrgSummary[];
      }>(MY_ORGANIZATIONS_QUERY, {}, { requestPolicy: "network-only" })
      .toPromise();

    const orgs = res.data?.myOrganizations ?? [];
    setOrganizations(orgs);
    return orgs;
  }, [client]);

  const applySession = useCallback(
    async (payload: AuthPayload): Promise<OrgSummary[]> => {
      setAccessToken(payload.accessToken);
      setUser(payload.user);
      scheduleSilentRefresh(payload.expiresInSeconds);
      const orgs = await refreshOrganizations();
      setStatus("authenticated");
      return orgs;
    },
    [refreshOrganizations, scheduleSilentRefresh],
  );

  useEffect(() => {
    let active = true;

    (async () => {
      const payload = await refreshSessionRequest();
      if (!active) return;

      if (!payload) {
        setStatus("unauthenticated");
        return;
      }

      await applySession(payload);
    })();

    return () => {
      active = false;
      clearRefreshTimer();
      wsClient?.dispose();
    };
  }, [applySession, clearRefreshTimer, wsClient]);

  const login = useCallback(
    async (input: { email: string; password: string }) => {
      const res = await client
        .mutation<{ login: AuthPayload }>(LOGIN_MUTATION, { input })
        .toPromise();

      if (res.error || !res.data?.login) {
        throw new Error(
          extractGraphQLErrorMessage(res.error, "Invalid email or password."),
        );
      }

      return applySession(res.data.login);
    },
    [applySession, client],
  );

  const register = useCallback(
    async (input: { name: string; email: string; password: string }) => {
      const res = await client
        .mutation<{ register: AuthPayload }>(REGISTER_MUTATION, { input })
        .toPromise();

      if (res.error || !res.data?.register) {
        throw new Error(
          extractGraphQLErrorMessage(res.error, "Unable to create account."),
        );
      }

      return applySession(res.data.register);
    },
    [applySession, client],
  );

  const logout = useCallback(async () => {
    clearRefreshTimer();
    try {
      await client.mutation(LOGOUT_MUTATION, {}).toPromise();
    } finally {
      setAccessToken(null);
      setUser(null);
      setOrganizations([]);
      setStatus("unauthenticated");
      wsClient?.terminate();
    }
  }, [clearRefreshTimer, client, wsClient]);

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      user,
      organizations,
      wsStatus,
      login,
      register,
      logout,
      refreshOrganizations,
    }),
    [
      status,
      user,
      organizations,
      wsStatus,
      login,
      register,
      logout,
      refreshOrganizations,
    ],
  );

  return (
    <UrqlProvider value={client}>
      <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
    </UrqlProvider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside an AuthProvider");
  }
  return ctx;
}
