"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useApp } from "@/lib/app-context";

export type TeamMember = { id: number; name: string; active: boolean };

let teamCache: Promise<TeamMember[]> | null = null;

/** Active team members, loaded once per page view. */
export function useTeam() {
  const [team, setTeam] = useState<TeamMember[]>([]);
  useEffect(() => {
    teamCache ??= api<TeamMember[]>("/users").then((u) => u.filter((x) => x.active)).catch(() => { teamCache = null; return []; });
    teamCache.then(setTeam);
  }, []);
  return team;
}

/** "Give to someone" button that opens a small form and saves a task. */
export function AddTask({ title, link = "", providerId, sourceKey = "", label = "Give to a team member", small = false, startOpen = false, onDone, onCancel }: {
  title: string; link?: string; providerId?: number; sourceKey?: string; label?: string; small?: boolean; startOpen?: boolean; onDone?: () => void; onCancel?: () => void;
}) {
  const { user, toast, reloadMeta } = useApp();
  const team = useTeam();
  const [open, setOpen] = useState(startOpen);
  const [f, setF] = useState({ title, assignee_id: user.id, due_on: "", note: "" });
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    try {
      const t = await api("/tasks", { body: { ...f, link, provider_id: providerId ?? null, source_key: sourceKey } });
      toast(t.assignee_id === user.id ? "Added to your tasks" : `Task given to ${t.assignee_name}`);
      setOpen(false);
      reloadMeta();
      onDone?.();
    } catch (e: any) { toast(e.message, true); } finally { setBusy(false); }
  }

  if (!open) return <button className={"btn" + (small ? " sm" : "")} style={{ alignSelf: "flex-start" }} onClick={() => { setF({ title, assignee_id: user.id, due_on: "", note: "" }); setOpen(true); }}>{label}</button>;
  return (
    <div className="card pad" style={{ display: "flex", flexDirection: "column", gap: 8, minWidth: 260 }}>
      <div className="field"><label>What needs to be done</label><input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} autoFocus /></div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <div className="field" style={{ flex: 1, minWidth: 140 }}><label>Who</label>
          <select value={f.assignee_id} onChange={(e) => setF({ ...f, assignee_id: +e.target.value })}>
            {team.map((m) => <option key={m.id} value={m.id}>{m.id === user.id ? `Me (${m.name})` : m.name}</option>)}
            {!team.length && <option value={user.id}>Me</option>}
          </select></div>
        <div className="field" style={{ flex: 1, minWidth: 140 }}><label>Due (optional)</label><input type="date" value={f.due_on} onChange={(e) => setF({ ...f, due_on: e.target.value })} /></div>
      </div>
      <div className="field"><label>Note (optional)</label><textarea rows={2} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></div>
      <div className="btns"><button className="btn primary sm" disabled={busy || !f.title.trim()} onClick={save}>Save task</button><button className="btn sm" onClick={() => { setOpen(false); onCancel?.(); }}>Cancel</button></div>
    </div>
  );
}
