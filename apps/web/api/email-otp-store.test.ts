/**
 * Store selection for the email OTP backend (`createOtpStore`).
 *
 * Regression test for the Vercel Marketplace Upstash integration, which
 * provisions the database under the legacy Vercel KV names
 * (`KV_REST_API_URL` / `KV_REST_API_TOKEN`) instead of
 * `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN`. Before this fix
 * the KV pair was ignored and the app silently fell back to the
 * in-memory store on Vercel, so a code sent by one function instance
 * was invisible to the instance handling the verify ("No verification
 * code is waiting for this wallet").
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  InMemoryOtpStore,
  UpstashRedisOtpStore,
  createOtpStore,
} from "./email-otp-store";
import type { OtpRecord } from "./email-otp-handler";

const NOW = 1_794_000_000_000;
const CONTRACT_ID = "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

function record(overrides: Partial<OtpRecord> = {}): OtpRecord {
  return {
    email: "user@example.com",
    codeHash: "a".repeat(64),
    createdAt: NOW,
    expiresAt: NOW + 5 * 60 * 1000,
    attempts: 0,
    sendsInWindow: 1,
    sendsWindowStart: NOW,
    resendAvailableAt: NOW + 60_000,
    verified: false,
    verifiedAt: null,
    ...overrides,
  };
}

function mockFetchOk() {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ result: "OK" }),
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("createOtpStore", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("uses the UPSTASH_REDIS_REST_* pair when set", async () => {
    const fetchMock = mockFetchOk();
    const store = createOtpStore(
      {
        UPSTASH_REDIS_REST_URL: "https://upstash.example.upstash.io",
        UPSTASH_REDIS_REST_TOKEN: "upstash-token",
      },
      () => NOW,
    );
    expect(store).toBeInstanceOf(UpstashRedisOtpStore);
    expect(store.persistent).toBe(true);
    await store.set(CONTRACT_ID, record());
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("https://upstash.example.upstash.io/set/"),
      expect.objectContaining({
        headers: { Authorization: "Bearer upstash-token" },
      }),
    );
  });

  it("falls back to the Vercel KV pair (KV_REST_API_URL / KV_REST_API_TOKEN)", async () => {
    const fetchMock = mockFetchOk();
    const store = createOtpStore(
      {
        KV_REST_API_URL: "https://kv.example.upstash.io",
        KV_REST_API_TOKEN: "kv-token",
      },
      () => NOW,
    );
    expect(store).toBeInstanceOf(UpstashRedisOtpStore);
    expect(store.persistent).toBe(true);
    await store.set(CONTRACT_ID, record());
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("https://kv.example.upstash.io/set/"),
      expect.objectContaining({
        headers: { Authorization: "Bearer kv-token" },
      }),
    );
  });

  it("prefers the UPSTASH_REDIS_REST_* pair when both pairs are set", async () => {
    const fetchMock = mockFetchOk();
    const store = createOtpStore(
      {
        UPSTASH_REDIS_REST_URL: "https://upstash.example.upstash.io",
        UPSTASH_REDIS_REST_TOKEN: "upstash-token",
        KV_REST_API_URL: "https://kv.example.upstash.io",
        KV_REST_API_TOKEN: "kv-token",
      },
      () => NOW,
    );
    await store.set(CONTRACT_ID, record());
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("https://upstash.example.upstash.io/set/"),
      expect.objectContaining({
        headers: { Authorization: "Bearer upstash-token" },
      }),
    );
  });

  it("falls back to in-memory when neither pair is set", () => {
    const store = createOtpStore({}, () => NOW);
    expect(store).toBeInstanceOf(InMemoryOtpStore);
    expect(store.persistent).toBe(false);
  });

  it("falls back to in-memory when only half of a pair is set", () => {
    expect(
      createOtpStore(
        { KV_REST_API_URL: "https://kv.example.upstash.io" },
        () => NOW,
      ),
    ).toBeInstanceOf(InMemoryOtpStore);
    expect(
      createOtpStore({ KV_REST_API_TOKEN: "kv-token" }, () => NOW),
    ).toBeInstanceOf(InMemoryOtpStore);
  });
});
