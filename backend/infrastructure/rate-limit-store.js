const { connectRedis, getRedisClient, isRedisConfigured } = require('./redis');

const INCREMENT_SCRIPT = `
local hits = redis.call('INCR', KEYS[1])
if hits == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  ttl = ARGV[1]
end
return { hits, ttl }
`;

const DECREMENT_SCRIPT = `
if redis.call('EXISTS', KEYS[1]) == 0 then return 0 end
local hits = redis.call('DECR', KEYS[1])
if hits <= 0 then redis.call('DEL', KEYS[1]) end
return hits
`;

class ResilientRateLimitStore {
  constructor({ namespace = 'api', prefix = process.env.REDIS_RATE_LIMIT_PREFIX || 'calmify:rate-limit' } = {}) {
    this.namespace = namespace;
    // express-rate-limit also uses this public prefix for its duplicate-hit
    // validation, so it must identify the policy as well as the Redis family.
    this.prefix = `${prefix}:${namespace}:`;
    this.windowMs = 60_000;
    this.localHits = new Map();
  }

  init(options) {
    this.windowMs = options.windowMs;
  }

  key(key) {
    return `${this.prefix}${key}`;
  }

  async increment(key) {
    const client = getRedisClient();
    if (client?.isReady) {
      try {
        const [totalHits, ttl] = await client.eval(INCREMENT_SCRIPT, {
          keys: [this.key(key)],
          arguments: [String(this.windowMs)]
        });
        return {
          totalHits: Number(totalHits),
          resetTime: new Date(Date.now() + Math.max(Number(ttl), 0))
        };
      } catch (error) {
        // A Redis outage must not turn into an outage of the protected API.
        void connectRedis();
      }
    } else if (isRedisConfigured()) {
      // Connection is deliberately non-blocking so a cold/unavailable Redis
      // instance cannot delay requests. New requests use Redis once it is ready.
      void connectRedis();
    }

    return this.incrementLocally(key);
  }

  async decrement(key) {
    const client = getRedisClient();
    if (client?.isReady) {
      try {
        await client.eval(DECREMENT_SCRIPT, { keys: [this.key(key)], arguments: [] });
        return;
      } catch (error) {
        void connectRedis();
      }
    }
    this.decrementLocally(key);
  }

  async resetKey(key) {
    this.localHits.delete(key);
    const client = getRedisClient();
    if (!client?.isReady) return;
    try {
      await client.del(this.key(key));
    } catch (error) {
      void connectRedis();
    }
  }

  resetAll() {
    this.localHits.clear();
  }

  shutdown() {
    this.resetAll();
  }

  incrementLocally(key) {
    if (this.localHits.size >= 1_000) this.removeExpiredLocalEntries();
    const now = Date.now();
    const existing = this.localHits.get(key);
    const entry = !existing || existing.resetAt <= now
      ? { hits: 0, resetAt: now + this.windowMs }
      : existing;

    entry.hits += 1;
    this.localHits.set(key, entry);
    return { totalHits: entry.hits, resetTime: new Date(entry.resetAt) };
  }

  decrementLocally(key) {
    const entry = this.localHits.get(key);
    if (!entry) return;
    entry.hits -= 1;
    if (entry.hits <= 0) this.localHits.delete(key);
  }

  removeExpiredLocalEntries(now = Date.now()) {
    for (const [key, entry] of this.localHits) {
      if (entry.resetAt <= now) this.localHits.delete(key);
    }
  }
}

const createRateLimitStore = (namespace) => new ResilientRateLimitStore({ namespace });

module.exports = { ResilientRateLimitStore, createRateLimitStore };
