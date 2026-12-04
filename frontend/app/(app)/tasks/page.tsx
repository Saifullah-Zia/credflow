"use client";
import Link from "next/link";
import { useState } from "react";
import { api, useApi } from "@/lib/api";
import { useApp } from "@/lib/app-context";
import { AddTask, useTeam } from "@/components/tasks";
import { ErrorBox, fmtDate, fmtDateTime, Loading } from "@/lib/ui";

const VIEWS: [string, string][] = [["mine", "Mine"], ["open", "Everyone's open tasks"], ["done", "Done"]];

function dueChip(due: string | null) {
  if (!due) return null;
  const days = Math.round((new Date(due + "T00:00:00").getTime() - new Date(new Date().toDateString()).getTime()) / 86400000);
  const [tone, text] = days < 0 ? ["red", `${-days} day${days === -1 ? "" : "s"} late`] : days === 0 ? ["amber", "Due today"] : days <= 3 ? ["amber", `Due in ${days} day${days === 1 ? "" : "s"}`] : ["gray", `Due ${fmtDate(due)}`];
  return <span className={"chip " + tone}>{text}</span>;
}

export default function TasksPage() {
  const { toast, reloadMeta } = useApp();
  const team = useTeam();
  const [view, setView] = useState("mine");
  const { data, error, reload } = useApi<any[]>(`/tasks?view=${view}`);
  const [sel, setSel] = useState<number[]>([]);
  const [to, setTo] = useState("");
  const [due, setDue] = useState("");

  async function change(ids: number[], body: Record<string, any>, msg: string) {
    try {
      await api("/tasks/bulk", { body: { ids, ...body } });
      toast(msg); setSel([]); setTo(""); setDue("");
      await reload(); reloadMeta();
    } catch (e: any) { toast(e.message, true); }
  }
  async function remove(t: any) {
    if (!confirm(`Remove the task "${t.title}"?`)) return;
    try { await api(`/tasks/${t.id}`, { method: "DELETE" }); toast("Task removed"); await reload(); reloadMeta(); } catch (e: any) { toast(e.message, true); }
  }

  const rows = data || [];
  const all = rows.length > 0 && sel.length === rows.length;
  const done = view === "done";

  return (
    <>
      <div className="pagehead">
        <div><h1>My tasks</h1><p className="sub">Work given to you or to the team. Give any dashboard item or enrollment to a person from its page.</p></div>
        <div className="btns"><AddTask title="" label="Add a task" onDone={reload} /></div>
      </div>
      <div className="btns" style={{ marginBottom: 12 }}>
        {VIEWS.map(([k, l]) => <button key={k} className={"btn sm" + (view === k ? " primary" : "")} onClick={() => { setView(k); setSel([]); }}>{l}</button>)}
      </div>
      {sel.length > 0 && !done && (
        <section className="card pad" style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginBottom: 12 }}>
          <b>{sel.length} selected</b>
          <button className="btn sm primary" onClick={() => change(sel, { status: "done" }, `${sel.length} marked done`)}>Mark done</button>
          <div className="field" style={{ margin: 0 }}><select value={to} onChange={(e) => setTo(e.target.value)} aria-label="Give to">
            <option value="">Give to…</option>{team.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></div>
          <button className="btn sm" disabled={!to} onClick={() => change(sel, { assignee_id: +to }, "Tasks given to " + team.find((m) => m.id === +to)?.name)}>Give</button>
          <div className="field" style={{ margin: 0 }}><input type="date" value={due} onChange={(e) => setDue(e.target.value)} aria-label="New due date" /></div>
          <button className="btn sm" disabled={!due} onClick={() => change(sel, { due_on: due }, "Due date changed")}>Set due date</button>
          <button className="btn sm" onClick={() => setSel([])}>Clear</button>
        </section>
      )}
      <section className="card">
        {error ? <ErrorBox error={error} retry={reload} /> : !data ? <Loading /> : !rows.length ? (
          <div className="empty">{view === "mine" ? "Nothing on your list. Use Add a task, or give a dashboard item to someone." : done ? "No finished tasks yet." : "No open tasks."}</div>
        ) : (
          <div className="scroll">
            <table>
              <thead><tr>
                {!done && <th style={{ width: 34 }}><input type="checkbox" checked={all} onChange={() => setSel(all ? [] : rows.map((t) => t.id))} aria-label="Select all" /></th>}
                <th>Task</th><th>Provider</th><th>{done ? "Done by" : "Who"}</th><th>{done ? "Finished" : "Due"}</th><th></th>
              </tr></thead>
              <tbody>
                {rows.map((t) => (
                  <tr key={t.id}>
                    {!done && <td><input type="checkbox" checked={sel.includes(t.id)} onChange={() => setSel(sel.includes(t.id) ? sel.filter((x) => x !== t.id) : [...sel, t.id])} aria-label={"Select " + t.title} /></td>}
                    <td><b>{t.link ? <Link href={t.link}>{t.title}</Link> : t.title}</b>
                      {t.note && <div className="small muted" style={{ whiteSpace: "pre-wrap" }}>{t.note}</div>}
                      <div className="small muted">Added by {t.created_by} on {fmtDate(t.created_at)}</div></td>
                    <td>{t.provider_id ? <Link href={"/providers/" + t.provider_id}>{t.provider_name}</Link> : <span className="muted">Not linked</span>}</td>
                    <td>{done ? t.done_by : t.assignee_name || <span className="muted">Nobody yet</span>}</td>
                    <td>{done ? fmtDateTime(t.done_at) : dueChip(t.due_on) || <span className="muted">No date</span>}</td>
                    <td><div className="btns" style={{ justifyContent: "flex-end" }}>
                      {done ? <button className="btn sm" onClick={() => change([t.id], { status: "open" }, "Task opened again")}>Open again</button>
                        : <button className="btn sm primary" onClick={() => change([t.id], { status: "done" }, "Done")}>Done</button>}
                      <button className="btn sm" onClick={() => remove(t)}>Remove</button>
                    </div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
