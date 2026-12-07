import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BoundedTtlCache } from "@/lib/bounded-cache";

describe("BoundedTtlCache", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-29T12:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("evicts least recently used entries when exceeding maxSize", () => {
    const cache = new BoundedTtlCache<string, number>(2, 60_000);
    cache.set("a", 1);
    cache.set("b", 2);
    // Touch "a" so "b" becomes LRU
    expect(cache.get("a")).toBe(1);
    cache.set("c", 3);

    expect(cache.size).toBe(2);
    expect(cache.get("a")).toBe(1);
    expect(cache.get("b")).toBeUndefined();
    expect(cache.get("c")).toBe(3);
  });

  it("expires entries after TTL and preserves null as a valid cached hit", () => {
    const cache = new BoundedTtlCache<number, string | null>(10, 1000);
    cache.set(1, null, 5000);
    expect(cache.get(1)).toBeNull();

    vi.advanceTimersByTime(5001);
    expect(cache.get(1)).toBeUndefined();
  });
});
