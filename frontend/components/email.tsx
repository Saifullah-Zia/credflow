"use client";
import { useState } from "react";
import { api } from "@/lib/api";
import { useApp } from "@/lib/app-context";
import { mailto } from "@/lib/ui";

export type Draft = { to: string; subject: string; body: string };

/** Review-and-send window. Nothing is sent until the person clicks Send. */
export function EmailDialog({ draft, onClose, onSent }: { draft: Draft; onClose: () => void; onSent?: () => void }) {
  const { meta, toast } = useApp();
  const [d, setD] = useState(draft);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function send() {
    setBusy(true); setErr("");
    try {
      const r = await api("/email/send", { body: d });
      toast(`Email sent to ${r.to.join(", ")}`);
      onSent?.(); onClose();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }

  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="modal" role="dialog" aria-label="Send email">
        <div className="head"><h3 style={{ margin: 0 }}>Review and send</h3><span className="small muted">From {meta.email_from}</span></div>
        <div className="body">
          <div className="field"><label htmlFor="em-to">To</label><input id="em-to" value={d.to} onChange={(e) => setD({ ...d, to: e.target.value })} /></div>
          <div className="field"><label htmlFor="em-su">Subject</label><input id="em-su" value={d.subject} onChange={(e) => setD({ ...d, subject: e.target.value })} /></div>
          <div className="field"><label htmlFor="em-bo">Message</label><textarea id="em-bo" rows={10} value={d.body} onChange={(e) => setD({ ...d, body: e.target.value })} /></div>
          {err && <div className="error">{err}</div>}
        </div>
        <div className="foot">
          <button className="btn" disabled={busy} onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy} onClick={send}>{busy ? "Sending…" : "Send email"}</button>
        </div>
      </div>
    </div>
  );
}

/** Email a provider: opens the review window when sending is set up, otherwise the computer's mail app. */
export function useProviderEmail() {
  const { meta } = useApp();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [after, setAfter] = useState<(() => void) | undefined>();
  function open(d: Draft, onSent?: () => void) {
    if (meta.email_live) { setDraft(d); setAfter(() => onSent); }
    else { mailto(d.to, d.subject, d.body); onSent?.(); }
  }
  const dialog = draft ? <EmailDialog draft={draft} onClose={() => setDraft(null)} onSent={after} /> : null;
  return { open, dialog };
}
