"use client";
import { useRef, useState } from "react";
import { api } from "@/lib/api";
import { useApp } from "@/lib/app-context";
import { ExpChip, fmtDate } from "@/lib/ui";

export type Doc = {
  id: number; provider_id: number; doc_type: string; filename: string; has_file: boolean; number: string; expires_on: string | null;
  days_left: number | null; extracted_by: string; extracted: any; renewal_requested: boolean; uploaded_at: string; provider_name?: string; issuer?: string; details?: string;
  replaces_id?: number | null; warnings?: string[]; replace_candidates?: Doc[]; archived_at?: string | null;
};

/** Drag-and-drop uploader. Each file is uploaded, encrypted and read by AI on the server. */
export function DocUpload({ providerId, onUploaded }: { providerId: number; onUploaded: (d: Doc) => void }) {
  const { toast, meta } = useApp();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [queue, setQueue] = useState<{ name: string; state: "wait" | "busy" | "done" | "error"; msg?: string; doc?: Doc; olds?: Doc[]; warn?: string[] }[]>([]);

  async function replaceOld(idx: number, d: Doc, old: Doc) {
    try {
      await api(`/documents/${d.id}/replaces`, { body: { old_id: old.id } });
      setQueue((q) => q.map((x, k) => (k === idx ? { ...x, olds: [] , msg: (x.msg || "") + " · replaced the older copy" } : x)));
      toast("Saved as the new version. The old one is archived.");
      onUploaded(d);
    } catch (e: any) { toast(e.message, true); }
  }

  async function upload(files: File[]) {
    if (!files.length) return;
    const start = queue.length;
    setQueue((q) => [...q, ...files.map((f) => ({ name: f.name, state: "wait" as const }))]);
    for (let i = 0; i < files.length; i++) {
      const idx = start + i;
      setQueue((q) => q.map((x, k) => (k === idx ? { ...x, state: "busy" } : x)));
      const form = new FormData();
      form.append("file", files[i]);
      try {
        const d = await api<Doc>(`/providers/${providerId}/documents`, { form });
        const msg = d.extracted_by === "failed" ? d.extracted?.notes : `${d.doc_type}${d.number ? " · " + d.number : ""}${d.expires_on ? " · expires " + fmtDate(d.expires_on) : ""}`;
        setQueue((q) => q.map((x, k) => (k === idx ? { ...x, state: d.extracted_by === "failed" ? "error" : "done", msg, doc: d, olds: d.replace_candidates || [], warn: d.warnings || [] } : x)));
        onUploaded(d);
      } catch (e: any) {
        setQueue((q) => q.map((x, k) => (k === idx ? { ...x, state: "error", msg: e.message } : x)));
        toast(e.message, true);
      }
    }
  }

  return (
    <div>
      <div className={"drop" + (over ? " over" : "")}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); upload([...e.dataTransfer.files]); }}>
        <b>Drop provider documents here</b>
        <p className="small" style={{ margin: "6px 0 12px" }}>CV, license, DEA, board certificate, malpractice COI, CAQH, diploma · PDF, JPG or PNG · up to 25 MB</p>
        <button type="button" className="btn" onClick={() => input.current?.click()}>Choose files</button>
        <input ref={input} type="file" multiple accept=".pdf,.png,.jpg,.jpeg,.gif,.webp" style={{ display: "none" }}
          onChange={(e) => { upload([...(e.target.files || [])]); e.target.value = ""; }} />
        <p className="small" style={{ margin: "10px 0 0" }}>{meta.ai_live ? `AI reads each file with ${meta.model_name}.` : "Demo AI mode: the document type is guessed from the file name; you enter the number and expiry."}</p>
      </div>
      {queue.length > 0 && (
        <div className="list" style={{ marginTop: 12 }}>
          {queue.map((f, i) => (
            <div className="item" key={i} style={{ padding: "8px 4px", flexWrap: "wrap" }}>
              {f.state === "busy" ? <div className="spin" /> : <i className="dot" style={{ background: f.state === "done" ? "#16A34A" : f.state === "error" ? "#DC2626" : "#CBD5E1" }} />}
              <div className="grow"><b>{f.name}</b> {f.msg && <span className="small muted">{f.msg}</span>}</div>
              <span className="small muted">{f.state === "busy" ? "Encrypting & reading…" : f.state === "wait" ? "Waiting" : f.state === "done" ? "Saved" : "Not saved or needs manual entry"}</span>
              {f.warn?.map((w) => <div key={w} className="small" style={{ flexBasis: "100%", color: "#B91C1C" }}>{w}</div>)}
              {f.doc && f.olds && f.olds.length > 0 && (
                <div className="small" style={{ flexBasis: "100%", display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                  Is this a newer copy of {f.olds.length === 1 ? "this document" : "one of these"}?
                  {f.olds.map((o) => <button key={o.id} className="btn sm" onClick={() => replaceOld(i, f.doc!, o)}>Yes, replaces {o.filename}{o.expires_on ? " (exp " + fmtDate(o.expires_on) + ")" : ""}</button>)}
                  <button className="btn sm" onClick={() => setQueue((q) => q.map((x, k) => (k === i ? { ...x, olds: [] } : x)))}>No, keep both</button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** One editable document row (type, number, expiry). */
export function DocRow({ d, onChange, showProvider }: { d: Doc; onChange: () => void; showProvider?: boolean }) {
  const { meta, toast } = useApp();
  const [edit, setEdit] = useState(false);
  const [form, setForm] = useState({ doc_type: d.doc_type, number: d.number, expires_on: d.expires_on || "", issuer: d.issuer || "", details: d.details || "" });
  const low: string[] = d.extracted?.uncertain_fields || [];
  const [versions, setVersions] = useState<Doc[] | null>(null);
  async function showVersions() {
    if (versions) return setVersions(null);
    try { setVersions(await api<Doc[]>(`/documents/${d.id}/versions`)); } catch (e: any) { toast(e.message, true); }
  }

  async function save() {
    try {
      await api(`/documents/${d.id}`, { method: "PATCH", body: form });
      setEdit(false);
      toast("Document updated");
      onChange();
    } catch (e: any) { toast(e.message, true); }
  }
  async function remove() {
    if (!confirm(`Archive ${d.doc_type} (${d.filename})?

It stops counting for expirables and applications. You can restore it from Archived documents on the provider's Documents tab.`)) return;
    try { await api(`/documents/${d.id}`, { method: "DELETE" }); toast("Document archived"); onChange(); } catch (e: any) { toast(e.message, true); }
  }

  if (edit)
    return (
      <tr>
        {showProvider && <td>{d.provider_name}</td>}
        <td><div className="field"><select value={form.doc_type} onChange={(e) => setForm({ ...form, doc_type: e.target.value })}>{meta.doc_types.map((t) => <option key={t}>{t}</option>)}</select></div></td>
        <td><div className="field"><input value={form.number} onChange={(e) => setForm({ ...form, number: e.target.value })} aria-label="Number" placeholder="Number" />
          <input value={form.issuer} onChange={(e) => setForm({ ...form, issuer: e.target.value })} aria-label="Issuer" placeholder={form.doc_type.startsWith("Malpractice") ? "Insurance carrier" : "Issued by (board, state, hospital)"} />
          {form.doc_type === "Malpractice COI" && <input value={form.details} onChange={(e) => setForm({ ...form, details: e.target.value })} aria-label="Coverage limits" placeholder="Limits, e.g. $1M / $3M" />}
        </div></td>
        <td><div className="field"><input type="date" value={form.expires_on} onChange={(e) => setForm({ ...form, expires_on: e.target.value })} aria-label="Expiry date" /></div></td>
        <td></td>
        <td><div className="btns"><button className="btn sm primary" onClick={save}>Save</button><button className="btn sm" onClick={() => setEdit(false)}>Cancel</button></div></td>
      </tr>
    );
  return (
    <tr>
      {showProvider && <td><a href={"/providers/" + d.provider_id}>{d.provider_name}</a></td>}
      <td>
        <b>{d.doc_type}</b>
        <div className="small muted">
          {d.has_file ? <a href={`/api/documents/${d.id}/file`} target="_blank" rel="noreferrer">{d.filename}</a> : d.filename}
          {d.extracted_by && !["sample", "manual"].includes(d.extracted_by) && (
            <span className={"src" + (d.extracted_by === "failed" ? " miss" : "")}>{d.extracted_by === "demo" ? "Demo: check fields" : d.extracted_by === "failed" ? "AI could not read" : "Read by " + d.extracted_by}</span>
          )}
        </div>
        {d.extracted?.notes && d.extracted_by !== "demo" && <div className="small muted" style={{ marginTop: 3 }}>{d.extracted.notes}</div>}
        {d.warnings?.map((w) => <div key={w} className="small" style={{ marginTop: 3, color: "#B91C1C" }}>{w}</div>)}
        {d.replaces_id && <button className="btn sm" style={{ marginTop: 4 }} onClick={showVersions}>{versions ? "Hide older versions" : "Older versions"}</button>}
        {versions && <div className="small muted" style={{ marginTop: 4 }}>{versions.slice(1).map((v) => (
          <div key={v.id}>{v.has_file ? <a href={`/api/documents/${v.id}/file`} target="_blank" rel="noreferrer">{v.filename}</a> : v.filename}{v.expires_on ? " · expiry " + fmtDate(v.expires_on) : ""} · uploaded {fmtDate(v.uploaded_at)}</div>))}</div>}
      </td>
      <td>{d.number || "Not added"} {low.includes("document_number") && <span className="chip amber">Check</span>}
        {(d.issuer || d.details) && <div className="small muted">{[d.issuer, d.details && "Limits " + d.details].filter(Boolean).join(" · ")}</div>}</td>
      <td>{fmtDate(d.expires_on)} {low.includes("expiry_date") && <span className="chip amber">Check</span>}</td>
      <td><ExpChip days={d.days_left} />{d.renewal_requested && <> <span className="chip blue">Renewal requested</span></>}</td>
      <td><div className="btns"><button className="btn sm" onClick={() => setEdit(true)}>Edit</button><button className="btn sm danger" onClick={remove}>Archive</button></div></td>
    </tr>
  );
}
