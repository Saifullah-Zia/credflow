import { E2E } from "./env";

/** Prepare the throwaway backend: set the admin's own password and add two made-up providers. */
async function req(path: string, init: RequestInit & { cookie?: string } = {}): Promise<Response> {
  const headers: Record<string, string> = { "Content-Type": "application/json", ...(init.cookie ? { Cookie: init.cookie } : {}) };
  return fetch(E2E.api + "/api" + path, { ...init, headers });
}

export default async function globalSetup(): Promise<void> {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(E2E.api + "/api/health")).ok) break; } catch { /* starting */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  let r = await req("/auth/login", { method: "POST", body: JSON.stringify({ email: E2E.adminEmail, password: E2E.startPassword }) });
  if (!r.ok) throw new Error(`e2e admin sign-in failed: ${r.status} ${await r.text()}`);
  const cookie = (r.headers.getSetCookie?.() || [r.headers.get("set-cookie") || ""]).map((c) => c.split(";")[0]).join("; ");
  r = await req("/auth/password", { method: "POST", cookie, body: JSON.stringify({ current: E2E.startPassword, new: E2E.password }) });
  if (!r.ok) throw new Error(`e2e password change failed: ${r.status} ${await r.text()}`);

  const make = async (body: object, license: object) => {
    const p = await req("/providers", { method: "POST", cookie, body: JSON.stringify(body) });
    if (!p.ok) throw new Error(`provider: ${p.status} ${await p.text()}`);
    const { id } = await p.json();
    const l = await req(`/providers/${id}/licenses`, { method: "POST", cookie, body: JSON.stringify(license) });
    if (!l.ok) throw new Error(`license: ${l.status} ${await l.text()}`);
  };
  // synthetic people: names, numbers and addresses are invented
  await make({ name: "Alpha Sample", specialty: "Family Medicine", npi: "1234567893", state: "MD", email: "alpha.sample@example.test",
    phone: "410-555-0101", suffix: "MD", practice_address: "100 Test Avenue, Testville, MD 20850" },
    { kind: "State license", state: "MD", number: "D0000001", expires_on: "2027-09-30", is_primary: true });
  await make({ name: "Beta Example", specialty: "Pediatrics", npi: "1245319599", state: "VA", email: "beta.example@example.test",
    suffix: "DO", practice_address: "200 Sample Road, Mocktown, VA 22030" },
    { kind: "State license", state: "VA", number: "0101000002", expires_on: "2028-03-31", is_primary: true });
}
