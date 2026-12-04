import { useEffect, useRef } from "react";
import type { Trust } from "../shared/types";

export function TrustChip({ trust }: { trust: Trust }) {
  if (trust === "verified") return <span className="chip green" title="Checked at the primary source">Verified</span>;
  if (trust === "entered") return <span className="chip blue" title="Entered in CredFlow by a team member">On file</span>;
  if (trust === "unconfirmed") return <span className="chip amber" title="Read from a document by AI, not reviewed yet">Unconfirmed</span>;
  return <span className="chip gray">Not added</span>;
}

/** Accessible confirm dialog (focus moves into it; Escape cancels). */
export function Confirm({ open, title, children, okText, danger, onOk, onCancel }: {
  open: boolean; title: string; children: React.ReactNode; okText: string; danger?: boolean; onOk: () => void; onCancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} onCancel={(e) => { e.preventDefault(); onCancel(); }} aria-labelledby="dlg-title">
      <h3 id="dlg-title" style={{ marginTop: 0 }}>{title}</h3>
      <div className="small">{children}</div>
      <div className="row" style={{ justifyContent: "flex-end", marginTop: 12 }}>
        <button className="btn" onClick={onCancel}>Cancel</button>
        <button className={"btn " + (danger ? "danger" : "primary")} onClick={onOk} autoFocus>{okText}</button>
      </div>
    </dialog>
  );
}

export function Spinner({ text = "Loading…" }: { text?: string }) {
  return <div className="muted small" role="status">{text}</div>;
}
