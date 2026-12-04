"use client";
import Link from "next/link";
import React from "react";

/** "2027-01-31" or ISO datetime -> "Jan 31, 2027" (no timezone shift for plain dates). */
export function fmtDate(s?: string | null): string {
  if (!s) return "Not added";
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  const d = m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(s);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

export function fmtDateTime(s?: string | null): string {
  if (!s) return "Not added";
  return new Date(s).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

export function fmtTime(s?: string | null): string {
  if (!s) return "";
  const d = new Date(s);
  const today = new Date();
  return d.toDateString() === today.toDateString()
    ? d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })
    : d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export function money(v: number): string {
  return "$" + (v < 10 ? v.toFixed(2) : v.toFixed(0));
}

export function StageChip({ stage, stages, href }: { stage: number; stages: string[]; href?: string }) {
  if (href) return <Link className={"chip s" + stage} href={href}>{stages[stage]}</Link>;
  return <span className={"chip s" + stage}>{stages[stage]}</span>;
}

export function ExpChip({ days }: { days: number | null | undefined }) {
  if (days == null) return <span className="chip gray">No expiry</span>;
  const c = days <= 30 ? "red" : days <= 60 ? "amber" : days <= 120 ? "blue" : "green";
  return <span className={"chip " + c}>{days < 0 ? `Expired ${-days}d ago` : days + " days"}</span>;
}

export function TypeChip({ type }: { type: string }) {
  return <span className={"chip " + (type === "Government" ? "blue" : "teal")}>{type}</span>;
}

export function VerChip({ verified }: { verified: boolean }) {
  return verified ? <span className="chip green">Checked against payer site</span> : <span className="chip amber">Confirm with your team</span>;
}

export function Loading({ text = "Loading…" }: { text?: string }) {
  return <div className="loading"><div className="spin" /> {text}</div>;
}

export function ErrorBox({ error, retry }: { error: string; retry?: () => void }) {
  return (
    <div className="card empty">
      <div className="error">{error}</div>
      {retry && <button className="btn sm" style={{ marginTop: 10 }} onClick={retry}>Try again</button>}
    </div>
  );
}

export function Kv({ k, v, src, miss }: { k: string; v: React.ReactNode; src?: string; miss?: boolean }) {
  return (
    <div>
      <span>{k}</span>
      <b>{v === "" || v == null ? <span className="muted">Not added</span> : v}</b>
      {src && <span className={"src" + (miss ? " miss" : "")}>{src}</span>}
    </div>
  );
}

export function Stepper({ steps, pos }: { steps: string[]; pos: number }) {
  return (
    <div className="stepper">
      {steps.map((s, i) => (
        <div key={s} className={"step " + (i < pos ? "done" : i === pos ? "cur" : "")}>
          <div className="n">{i < pos ? "✓" : i + 1}</div>
          {s}
        </div>
      ))}
    </div>
  );
}

export function mailto(to: string, subject: string, body: string) {
  window.location.href = `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
