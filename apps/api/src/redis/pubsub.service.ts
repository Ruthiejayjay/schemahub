import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

const ISO_DATE_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

function reviveDates(_key: string, value: unknown): unknown {
  if (typeof value === 'string' && ISO_DATE_REGEX.test(value)) {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed;
    }
  }
  return value;
}

type ChannelListener = (payload: unknown) => void;

@Injectable()
export class PubSubService implements OnModuleDestroy {
  private readonly logger = new Logger(PubSubService.name);
  private readonly publisher: Redis;
  private readonly subscriber: Redis;
  private readonly listeners = new Map<string, Set<ChannelListener>>();
  private readonly activeIterators = new Set<() => Promise<void>>();
  private destroyed = false;

  constructor(configService: ConfigService) {
    const redisUrl =
      configService.get<string>('REDIS_URL') ?? 'redis://localhost:6379';

    const commonOpts = {
      lazyConnect: true,
      enableReadyCheck: true,
      maxRetriesPerRequest: null,
    };

    this.publisher = new Redis(redisUrl, commonOpts);
    this.subscriber = new Redis(redisUrl, commonOpts);

    this.publisher.on('error', (err) => {
      this.logger.warn(`Redis PubSub publisher error: ${err.message}`);
    });
    this.subscriber.on('error', (err) => {
      this.logger.warn(`Redis PubSub subscriber error: ${err.message}`);
    });

    this.subscriber.on('message', (channel: string, rawMessage: string) => {
      const channelListeners = this.listeners.get(channel);
      if (!channelListeners || channelListeners.size === 0) return;

      let parsed: unknown;
      try {
        parsed = JSON.parse(rawMessage, reviveDates);
      } catch (err) {
        this.logger.warn(
          `Failed to parse PubSub message on ${channel}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
        return;
      }

      for (const listener of channelListeners) {
        listener(parsed);
      }
    });
  }

  private async ensureConnected(client: Redis): Promise<void> {
    if (client.status === 'wait') {
      await client.connect();
    }
  }

  async publish<T>(channel: string, payload: T): Promise<void> {
    if (this.destroyed) return;
    await this.ensureConnected(this.publisher);
    await this.publisher.publish(channel, JSON.stringify(payload));
  }

  async subscribe<T>(channel: string): Promise<AsyncIterableIterator<T>> {
    if (this.destroyed) {
      throw new Error('PubSubService has been shut down');
    }

    await this.ensureConnected(this.subscriber);

    const queue: T[] = [];
    const waiters: Array<(result: IteratorResult<T>) => void> = [];
    let closed = false;

    const listener: ChannelListener = (payload) => {
      if (closed) return;
      const typed = payload as T;
      const waiter = waiters.shift();
      if (waiter) {
        waiter({ value: typed, done: false });
      } else {
        queue.push(typed);
      }
    };

    let channelSet = this.listeners.get(channel);
    const shouldSubscribeRedis = !channelSet || channelSet.size === 0;
    if (!channelSet) {
      channelSet = new Set<ChannelListener>();
      this.listeners.set(channel, channelSet);
    }
    channelSet.add(listener);

    if (shouldSubscribeRedis) {
      try {
        await this.subscriber.subscribe(channel);
      } catch (err) {
        channelSet.delete(listener);
        if (channelSet.size === 0) this.listeners.delete(channel);
        throw err;
      }
    }

    const cleanup = async (): Promise<void> => {
      if (closed) return;
      closed = true;
      this.activeIterators.delete(cleanup);

      const currentSet = this.listeners.get(channel);
      if (currentSet) {
        currentSet.delete(listener);
        if (currentSet.size === 0) {
          this.listeners.delete(channel);
          if (!this.destroyed && this.subscriber.status === 'ready') {
            await this.subscriber.unsubscribe(channel).catch((err) => {
              this.logger.warn(
                `Failed to unsubscribe from ${channel}: ${
                  err instanceof Error ? err.message : String(err)
                }`,
              );
            });
          }
        }
      }

      while (waiters.length > 0) {
        const waiter = waiters.shift();
        waiter?.({ value: undefined as unknown as T, done: true });
      }
      queue.length = 0;
    };

    this.activeIterators.add(cleanup);

    const iterator: AsyncIterableIterator<T> = {
      [Symbol.asyncIterator]() {
        return this;
      },
      next(): Promise<IteratorResult<T>> {
        if (queue.length > 0) {
          return Promise.resolve({
            value: queue.shift() as T,
            done: false,
          });
        }
        if (closed) {
          return Promise.resolve({
            value: undefined as unknown as T,
            done: true,
          });
        }
        return new Promise<IteratorResult<T>>((resolve) => {
          waiters.push(resolve);
        });
      },
      async return(): Promise<IteratorResult<T>> {
        await cleanup();
        return { value: undefined as unknown as T, done: true };
      },
      async throw(error?: unknown): Promise<IteratorResult<T>> {
        await cleanup();
        return Promise.reject(error);
      },
    };

    return iterator;
  }

  async onModuleDestroy(): Promise<void> {
    this.destroyed = true;
    await Promise.all([...this.activeIterators].map((fn) => fn()));
    this.listeners.clear();

    await Promise.all([
      this.subscriber.quit().catch(() => this.subscriber.disconnect()),
      this.publisher.quit().catch(() => this.publisher.disconnect()),
    ]);
  }
}