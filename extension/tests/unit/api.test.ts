import { beforeEach, describe, expect, it, vi } from "vitest";

const store: Record<string, unknown> = {};
const area = {
  get: vi.fn(async (k: string) => (k in store ? { [k]: store[k] } : {})),
  set: vi.fn(async (o: Record<string, unknown>) => Object.assign(store, o)),
  remove: vi.fn(async (k: string | string[]) => { for (const x of [k].flat()) delete store[x]; }),
};
(globalThis as unknown as { chrome: unknown }).chrome = {
  storage: { session: area, local: area, onChanged: { addListener: () => undefined, removeListener: () => undefined } },
};

const { ApiError, call } = await import("../../src/shared/api");
const { getSession, setSession } = await import("../../src/shared/session");

const user = { id: 1, name: "Test", email: "t@test.local", role: "specialist", role_label: "Specialist", can_fill: true, can_approve_mappings: false, can_reveal_tin: false, restricted: false };
const future = () => new Date(Date.now() + 3600_000).toISOString();
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("api.call", () => {
  beforeEach(() => { for (const k of Object.keys(store)) delete store[k]; });

  it("sends the session token and never cookies", async () => {
    await setSession({ token: "cfs_test", expiresAt: future(), idleMinutes: 30, user, apiUrl: "http://127.0.0.1:8011" });
    const f = vi.fn(async () => json(200, { ok: 1 }));
    await call("/ext/auth/me", { fetchImpl: f as unknown as typeof fetch });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://127.0.0.1:8011/api/ext/auth/me");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer cfs_test");
    expect(init.credentials).toBe("omit");
  });

  it("ends the sign-in on 401", async () => {
    await setSession({ token: "cfs_test", expiresAt: future(), idleMinutes: 30, user, apiUrl: "http://x" });
    const f = vi.fn(async () => json(401, { detail: "Signed out after 30 minutes without use." }));
    await expect(call("/ext/auth/me", { fetchImpl: f as unknown as typeof fetch })).rejects.toThrow("without use");
    expect(await getSession()).toBeNull();
  });

  it("keeps the sign-in on other errors", async () => {
    await setSession({ token: "cfs_test", expiresAt: future(), idleMinutes: 30, user, apiUrl: "http://x" });
    const f = vi.fn(async () => json(403, { detail: "No access" }));
    await expect(call("/ext/providers", { fetchImpl: f as unknown as typeof fetch })).rejects.toBeInstanceOf(ApiError);
    expect(await getSession()).not.toBeNull();
  });

  it("drops an expired session without calling the server", async () => {
    await setSession({ token: "cfs_old", expiresAt: new Date(Date.now() - 1000).toISOString(), idleMinutes: 30, user, apiUrl: "http://x" });
    const f = vi.fn();
    await expect(call("/ext/auth/me", { fetchImpl: f as unknown as typeof fetch })).rejects.toMatchObject({ status: 401 });
    expect(f).not.toHaveBeenCalled();
  });

  it("reports a network failure plainly", async () => {
    await setSession({ token: "cfs_test", expiresAt: future(), idleMinutes: 30, user, apiUrl: "http://x" });
    const f = vi.fn(async () => { throw new TypeError("fetch failed"); });
    await expect(call("/ext/auth/me", { fetchImpl: f as unknown as typeof fetch })).rejects.toThrow("cannot be reached");
  });
});
