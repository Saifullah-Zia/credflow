"use client";
import { useState } from "react";
import { fmtDateTime } from "@/lib/ui";

export type CheckRow = { item: string; ours: string; registry: string; status: "ok" | "warn" | "bad" | "info"; note: string };
export type NpiCheck = { checked_at: string; result: "ok" | "warn" | "bad"; rows: CheckRow[] };

const ICON = { ok: ["✓", "green"], warn: ["!", "amber"], bad: ["✕", "red"], info: ["i", "gray"] } as const;
const HEAD = {
  ok: ["green", "Everything matches NPPES"],
  warn: ["amber", "Found in NPPES. Look at the items marked !"],
  bad: ["red", "Problem found. Fix the items marked ✕ before you submit"],
} as const;

/** Lists saved as "a; b; c" show one per line. */
function Val({ v }: { v: string }) {
  const parts = (v || "").split(/;\s*/).filter(Boolean);
  if (parts.length < 2) return <>{v}</>;
  return <div style={{ display: "grid", gap: 2 }}>{parts.map((p) => <span key={p}>{p}</span>)}</div>;
}

/** Side by side comparison of our record with the NPPES registry. */
export function NpiChecks({ check, collapsible = false }: { check: NpiCheck; collapsible?: boolean }) {
  const [tone, text] = HEAD[check.result];
  const [open, setOpen] = useState(!collapsible || check.result !== "ok");
  const issues = check.rows.filter((r) => r.status === "warn" || r.status === "bad").length;
  return (
    <div className="card" style={{ marginTop: 12 }}>
      <div className="head">
        <span className={"chip " + tone}>{text}</span>
        <span className="btns">
          <span className="small muted">Checked {fmtDateTime(check.checked_at)} from the CMS NPPES registry</span>
          {collapsible && <button className="btn sm" onClick={() => setOpen(!open)}>{open ? "Hide details" : `Show details (${check.rows.length} items${issues ? `, ${issues} to look at` : ""})`}</button>}
        </span>
      </div>
      {open && (
        <>
          <div className="scroll">
            <table>
              <thead><tr><th style={{ width: 34 }}></th><th>Item</th><th>Saved here</th><th>In NPPES</th></tr></thead>
              <tbody>
                {check.rows.map((r, i) => (
                  <tr key={i}>
                    <td><span className={"chip " + ICON[r.status][1]} style={{ minWidth: 22, justifyContent: "center" }}>{ICON[r.status][0]}</span></td>
                    <td><b>{r.item}</b>{r.note && <div className="small" style={{ color: r.status === "bad" ? "#B91C1C" : r.status === "warn" ? "#B45309" : "var(--mute)", maxWidth: 360 }}>{r.note}</div>}</td>
                    <td><Val v={r.ours} /></td>
                    <td><Val v={r.registry} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="small muted pad" style={{ margin: 0 }}>NPPES does not show which group a provider belongs to. You link the provider to the group in each payer enrollment (for Medicare, that is the reassignment in PECOS). This check confirms both NPIs are correct and that names and addresses agree.</p>
        </>
      )}
    </div>
  );
}
