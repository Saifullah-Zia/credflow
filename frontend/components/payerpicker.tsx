"use client";
import { useApp } from "@/lib/app-context";

type Info = { all?: boolean; not_in?: string[]; states?: string[]; group?: boolean };

/** Payers to pre-tick for a provider: national ones, plus the plans of their state; group links only when they bill under a group. */
export function suggestedPayers(info: Info[], state: string, hasGroup: boolean): number[] {
  const st = (state || "").toUpperCase();
  return info.map((i, j) => ({ i, j })).filter(({ i }) => !(i.group && !hasGroup) && ((i.all && !(i.not_in || []).includes(st)) || (i.states || []).includes(st))).map(({ j }) => j);
}

export function PayerPicker({ value, onChange, state, hasGroup, locked = [] }: {
  value: number[]; onChange: (v: number[]) => void; state: string; hasGroup: boolean; locked?: number[];
}) {
  const { meta } = useApp();
  const sugg = suggestedPayers(meta.payer_info, state, hasGroup);
  const other = meta.payers.map((_, j) => j).filter((j) => !sugg.includes(j));
  const toggle = (j: number, on: boolean) => onChange(on ? [...value, j].sort((a, b) => a - b) : value.filter((x) => x !== j));
  const box = (j: number) => {
    const where = meta.payer_info[j]?.states?.length ? meta.payer_info[j].states!.join(", ") : "";
    return (
      <label key={j} className="card pad" style={{ display: "flex", gap: 8, alignItems: "center", cursor: locked.includes(j) ? "default" : "pointer", padding: "10px 12px" }}
        title={locked.includes(j) ? "Work has started on this enrollment, so it cannot be removed here" : undefined}>
        <input type="checkbox" checked={value.includes(j)} disabled={locked.includes(j)} onChange={(e) => toggle(j, e.target.checked)} style={{ width: 18, height: 18, accentColor: "#0F766E" }} />
        <span>{meta.payers[j]}{where && <span className="small muted"> · {where}</span>}</span>
      </label>
    );
  };
  return (
    <div>
      <div className="btns" style={{ justifyContent: "space-between", marginBottom: 8 }}>
        <b>Suggested{state ? ` for ${state.toUpperCase()}` : ""}{hasGroup ? " (bills under a group)" : " (solo)"}</b>
        <span className="btns">
          <button type="button" className="btn sm" onClick={() => onChange([...new Set([...value, ...sugg])].sort((a, b) => a - b))}>Tick all suggested</button>
          <button type="button" className="btn sm" onClick={() => onChange(value.filter((j) => locked.includes(j)))}>Clear</button>
        </span>
      </div>
      <div className="grid g4">{sugg.map(box)}</div>
      <div style={{ margin: "16px 0 8px" }}><b>Other payers</b> <span className="small muted">tick any the provider also needs</span></div>
      <div className="grid g4">{other.map(box)}</div>
    </div>
  );
}
