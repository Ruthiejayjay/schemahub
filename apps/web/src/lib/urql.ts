import {
  createClient as createWSClient,
  type Client as WSClient,
} from "graphql-ws";
import {
  cacheExchange,
  Client,
  fetchExchange,
  subscriptionExchange,
} from "urql";
import { REFRESH_SESSION_MUTATION, type AuthPayload } from "./graphql/auth";

export const API_URL =
  process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
export const WS_URL =
  process.env.NEXT_PUBLIC_WS_URL ?? "ws://localhost:4000/graphql";

export type WsConnectionStatus = "disconnected" | "connecting" | "connected";

let inMemoryAccessToken: string | null = null;
let inflightRefresh: Promise<AuthPayload | null> | null = null;

export function getAccessToken(): string | null {
  return inMemoryAccessToken;
}

export function setAccessToken(token: string | null): void {
  inMemoryAccessToken = token;
}

/**
 * Calls refreshSession directly over fetch with credentials: 'include'
 * so concurrent callers share a single refresh request.
 */
export async function refreshSessionRequest(): Promise<AuthPayload | null> {
  if (inflightRefresh) return inflightRefresh;

  inflightRefresh = (async () => {
    try {
      const response = await fetch(`${API_URL}/graphql`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: REFRESH_SESSION_MUTATION }),
      });

      if (!response.ok) {
        setAccessToken(null);
        return null;
      }

      const json = (await response.json()) as {
        data?: { refreshSession?: AuthPayload };
      };
      const payload = json.data?.refreshSession ?? null;
      setAccessToken(payload?.accessToken ?? null);
      return payload;
    } catch {
      return null;
    } finally {
      inflightRefresh = null;
    }
  })();

  return inflightRefresh;
}

export interface CreateAppUrqlClientOptions {
  onWsStatusChange?: (status: WsConnectionStatus) => void;
}

export function createUrqlClient(options: CreateAppUrqlClientOptions = {}): {
  client: Client;
  wsClient: WSClient | null;
} {
  const exchanges = [cacheExchange, fetchExchange];
  let wsClient: WSClient | null = null;

  if (typeof window !== "undefined") {
    wsClient = createWSClient({
      url: WS_URL,
      lazy: true,
      retryAttempts: Infinity,
      shouldRetry: () => Boolean(getAccessToken()),
      connectionParams: () => {
        const token = getAccessToken();
        return token ? { authorization: `Bearer ${token}` } : {};
      },
      on: {
        connecting: () => options.onWsStatusChange?.("connecting"),
        connected: () => options.onWsStatusChange?.("connected"),
        closed: () => options.onWsStatusChange?.("disconnected"),
      },
    });

    exchanges.push(
      subscriptionExchange({
        forwardSubscription(request) {
          const input = { ...request, query: request.query || "" };
          return {
            subscribe(sink) {
              const unsubscribe = wsClient!.subscribe(input, sink);
              return { unsubscribe };
            },
          };
        },
      }),
    );
  }

  const client = new Client({
    url: `${API_URL}/graphql`,
    fetchOptions: (): RequestInit => {
      const token = getAccessToken();
      const headers: Record<string, string> = {};
      if (token) {
        headers.authorization = `Bearer ${token}`;
      }
      return {
        credentials: "include",
        headers,
      };
    },
    exchanges,
  });

  return { client, wsClient };
}
