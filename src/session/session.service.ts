import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';

@Injectable()
export class SessionService implements OnModuleDestroy {
  private readonly redis: Redis;

  private readonly constructionFeedTtl = 3600;

  constructor() {
    this.redis = new Redis({
      host: '127.0.0.1',
      port: 6379,
    });
  }

  // Существующая авторизация

  async create(
    sessionId: string,
    userId: number,
    ttlSec: number = 3600,
  ): Promise<void> {
    await this.redis.setex(
      `session:${sessionId}`,
      ttlSec,
      String(userId),
    );
  }

  async getUserId(
    sessionId: string,
  ): Promise<number | null> {
    const userIdStr = await this.redis.get(
      `session:${sessionId}`,
    );

    return userIdStr
      ? parseInt(userIdStr, 10)
      : null;
  }

  async destroy(sessionId: string): Promise<void> {
    await this.redis.del(`session:${sessionId}`);
  }

  // Лента строительных проектов

  private constructionFeedKey(
    feedId: string,
  ): string {
    return `construction:index:feed:${feedId}`;
  }

  async getConstructionFeed(
    feedId: string,
  ): Promise<{
    ids: number[];
    position: number;
  }> {
    const key = this.constructionFeedKey(feedId);

    const [feed, position] = await Promise.all([
      this.redis.hgetall(key),
      this.redis.get(`${key}:position`),
    ]);

    const ids = Object.entries(feed)
      .sort(([a], [b]) => Number(a) - Number(b))
      .map(([, itemId]) => Number(itemId));

    return {
      ids,
      position: Number(position ?? 1),
    };
  }

  async saveConstructionFeed(
    feedId: string,
    ids: number[],
  ): Promise<void> {
    if (ids.length === 0) {
      return;
    }

    const key = this.constructionFeedKey(feedId);

    const fields = Object.fromEntries(
      ids.map((id, index) => [
        String(index + 1),
        String(id),
      ]),
    );

    await this.redis
      .multi()
      .del(key)
      .hset(key, fields)
      .expire(key, this.constructionFeedTtl)
      .setex(
        `${key}:position`,
        this.constructionFeedTtl,
        '1',
      )
      .exec();
  }

  async setConstructionFeedPosition(
    feedId: string,
    position: number,
  ): Promise<void> {
    const key = this.constructionFeedKey(feedId);

    await this.redis
      .multi()
      .setex(
        `${key}:position`,
        this.constructionFeedTtl,
        String(position),
      )
      .expire(key, this.constructionFeedTtl)
      .exec();
  }

  onModuleDestroy(): void {
    this.redis.disconnect();
  }
}