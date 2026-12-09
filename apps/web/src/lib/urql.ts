import { createClient as createWSClient } from 'graphql-ws';
import { cacheExchange, Client, fetchExchange, subscriptionExchange } from 'urql';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
const WS_URL = process.env.NEXT_PUBLIC_WS_URL ?? 'ws://localhost:4000/graphql';

export function createUrqlClient(getAccessToken?: () => string | null): Client {
  const exchanges = [cacheExchange, fetchExchange];

  if (typeof window !== 'undefined') {
    const wsClient = createWSClient({
      url: WS_URL,
      connectionParams: () => {
        const token = getAccessToken?.();
        return token ? { authorization: `Bearer ${token}` } : {};
      },
    });

    exchanges.push(
      subscriptionExchange({
        forwardSubscription(request) {
          const input = { ...request, query: request.query || '' };
          return {
            subscribe(sink) {
              const unsubscribe = wsClient.subscribe(input, sink);
              return { unsubscribe };
            },
          };
        },
      }),
    );
  }

  return new Client({
    url: `${API_URL}/graphql`,
    fetchOptions: (): RequestInit => {
      const token = getAccessToken?.();
      const headers: Record<string, string> = {};
      if (token) {
        headers.authorization = `Bearer ${token}`;
      }
      return {
        credentials: 'include',
        headers,
      };
    },
    exchanges,
  });
}
