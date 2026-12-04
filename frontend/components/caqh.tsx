"use client";
import { api } from "@/lib/api";
import { useApp } from "@/lib/app-context";

const LOOK: Record<string, [string, string]> = {
  not_authorized: ["red", "Not authorized"],
  requested: ["amber", "Asked to authorize"],
  authorized: ["green", "Authorized"],
  unconfirmed: ["amber", "Not confirmed"],
};

/** CAQH access for one payer: status chip and the next buttons. Nothing is assumed: a person records each step. */
export function CaqhStatus({ pid, payer, state = "", status, done }: { pid: number | string; payer: number; state?: string; status: string; done: () => void }) {
  const { toast } = useApp();
  const [tone, label] = LOOK[status] || LOOK.not_authorized;
  async function set(s: string, msg: string) {
    try { await api(`/providers/${pid}/caqh-auth`, { body: { payer, state, status: s } }); toast(msg); done(); } catch (e: any) { toast(e.message, true); }
  }
  return (
    <span className="btns" style={{ display: "inline-flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
      <span className={"chip " + tone} title={status === "unconfirmed" ? "Marked automatically by an older version of the app. Check in CAQH ProView and confirm." : undefined}>{label}</span>
      {status !== "requested" && status !== "authorized" && <button className="btn sm" onClick={() => set("requested", "Saved: provider asked to authorize")}>Asked the provider</button>}
      {status !== "authorized" && <button className="btn sm" onClick={() => set("authorized", "Saved: authorized in CAQH")}>Checked in CAQH: authorized</button>}
      {status === "authorized" && <button className="btn sm" onClick={() => set("not_authorized", "Saved: not authorized")}>Undo</button>}
    </span>
  );
}
