import { useEffect, useState } from "react";
import { APP_URL } from "../shared/config";
import { getPrefs, setPrefs } from "../shared/session";
import { STATUS_TEXT, type Row, type RowStatus } from "../engine/plan";
import { CATALOG, FIELD_KEYS, type FieldKey } from "../shared/catalog";
import type { ExtUser, PortalMatch, ProviderRow } from "../shared/types";
import type { counts as countsFn } from "../engine/plan";
import type { Target } from "./page";
import { TrustChip } from "./ui";

const TONE: Record<RowStatus, string> = {
  ready: "green", check: "purple", has_value: "gray", missing: "red", reveal: "amber", cant_format: "amber", unmatched: "gray", protected: "gray", filled: "teal", failed: "red",
};
const FILTERS: [string, string, (r: Row) => boolean][] = [
  ["todo", "To review", (r) => !["protected", "unmatched"].includes(r.status) || r.field.required],
  ["all", "All fields", () => true],
  ["check", "To check", (r) => ["check", "cant_format", "reveal"].includes(r.status)],
  ["missing", "Missing", (r) => r.status === "missing"],
  ["unmatched", "Not matched", (r) => r.status === "unmatched"],
];

export function AutofillTab(p: {
  user: ExtUser; target: Target | null; portal: PortalMatch | null; access: boolean; fillAllowed: boolean; blocked: boolean;
  provider: ProviderRow | null; dataLoaded: boolean; rows: Row[]; counts: ReturnType<typeof countsFn>; busy: string; changed: boolean; canUndo: boolean;
  selected: Set<string>; setSelected: (s: Set<string>) => void; adapter: string;
  onCredflow: boolean; lastFill: { filled: number; tried: number; noUndo: number } | null; onDismissFill: () => void;
  onAllow: () => void; onScan: () => void; onFill: (m: "confirmed" | "selected") => void; onUndo: () => void; onHighlight: () => void; onClear: () => void;
  onReveal: (k: FieldKey) => void; onPick: (r: Row, value: string) => void; onMap: (r: Row, k: FieldKey) => void; onFocus: (r: Row) => void;
}) {
  const [filter, setFilter] = useState("todo");
  const [guide, setGuide] = useState(false);
  useEffect(() => { void getPrefs().then((x) => setGuide(!x.guideHidden)); }, []);
  const { target, portal, counts: c } = p;
  const guideBox = guide && (
    <section className="card guide" aria-label="How CredFlow works">
      <div className="row"><h3 className="grow" style={{ margin: 0 }}>How it works</h3>
        <button className="btn link small" onClick={() => { setGuide(false); void setPrefs({ guideHidden: true }); }}>Hide</button></div>
      <ol className="small steps">
        <li className={p.provider ? "done" : ""}>Choose the provider above.</li>
        <li className={target && !p.onCredflow ? "done" : ""}>Open the payer portal in a tab and sign in to it as usual.</li>
        <li>CredFlow reads the form. Click <b>Fill ready fields</b>, check each field, then submit the form yourself.</li>
      </ol>
      <div className="small muted">On sites where autofill is off, use the <b>Provider values</b> tab: click a value to copy it.</div>
    </section>
  );
  if (!target) return <>{guideBox}<section className="card small muted">Open a payer portal in a tab in this window. CredFlow works on the page in the tab you are looking at.</section></>;
  if (p.onCredflow) return (
    <>{guideBox}
      <section className="card">
        <b>This is CredFlow itself</b>
        <p className="small" style={{ margin: "6px 0 0" }}>Open the payer portal (CAQH, Availity, a Medicaid site…) in another tab. The panel follows the tab you are looking at.</p>
        <p className="small muted" style={{ margin: "6px 0 0" }}>Need a value now? Use the <b>Provider values</b> tab and click a value to copy it.</p>
      </section>
    </>
  );

  const portalBox = (
    <section className="card" aria-label="Detected portal">
      <div className="row">
        <div className="grow"><b>{portal?.portal?.name || target.host}</b>
          <div className="small muted">{target.host}{portal?.portal ? ` · adapter ${p.adapter}` : ""}</div></div>
        {portal?.status === "allowed" ? <span className="chip green">Autofill allowed</span>
          : portal?.status === "disabled" ? <span className="chip gray">Turned off</span>
          : portal?.status === "restricted" ? <span className="chip red">Not allowed</span>
          : <span className="chip gray">Not set up</span>}
      </div>
      {portal?.message && portal.status !== "not_listed" && <p className="small muted" style={{ margin: "6px 0 0" }}>{portal.message}</p>}
      {portal?.portal?.is_mock && <p className="small muted" style={{ margin: "6px 0 0" }}>Test portal with synthetic pages.</p>}
      {portal?.portal?.notes && !portal.portal.is_mock && <p className="small muted" style={{ margin: "6px 0 0" }}>{portal.portal.notes}</p>}
    </section>
  );
  if (!p.fillAllowed) return (
    <>{guideBox}{portalBox}
      <section className="card small">
        <b>Autofill is off on this site.</b> You can still use CredFlow here: open the <b>Provider values</b> tab and click any value to copy it, then paste it into the form.
        {p.user.can_approve_mappings ? (
          <div style={{ marginTop: 8 }}>
            {portal?.status === "not_listed" ? "To turn on autofill, add this site as a portal after checking its terms of use." : "A manager can turn autofill on in CredFlow after checking the portal's terms and testing it."}
            <div style={{ marginTop: 6 }}><a className="btn sm" href={`${APP_URL}/portals?add=${encodeURIComponent(target.host)}`} target="_blank" rel="noreferrer">
              {portal?.status === "not_listed" ? `Add ${target.host} in CredFlow` : "Open Portals in CredFlow"}</a></div>
          </div>
        ) : <div className="muted" style={{ marginTop: 6 }}>Want autofill here? Ask a manager to set up this portal in CredFlow.</div>}
      </section>
    </>
  );
  if (!p.access) return <>{guideBox}{portalBox}<section className="card"><p className="small" style={{ marginTop: 0 }}>Chrome needs your permission for CredFlow to read the form on <b>{target.host}</b>. Only this site is asked for.</p>
    <button className="btn primary" onClick={p.onAllow}>Allow CredFlow on {target.host}</button></section></>;
  if (!p.provider) return <>{guideBox}{portalBox}<section className="card small muted">Choose a provider above to start.</section></>;

  const shown = p.rows.filter(FILTERS.find(([k]) => k === filter)?.[2] ?? (() => true));
  const selectable = (r: Row) => !!r.value && ["ready", "check", "has_value", "failed"].includes(r.status);
  const canFill = p.user.can_fill && !p.blocked && p.dataLoaded;
  // the page's own choices, for a drop-down CredFlow could not match on its own: pick once and CredFlow fills it
  const choices = (r: Row) => r.field.options.filter((o) => o.value && !/^(-+.*|select.*|choose.*|please.*)$/i.test(o.text.trim()));
  const pickable = (r: Row) => canFill && !!r.match.key && choices(r).length > 0 && ["cant_format", "check", "missing", "failed"].includes(r.status);
  return (
    <>
      {guideBox}
      {portalBox}
      {p.lastFill && (
        <section className="card summary" role="status" aria-label="Fill result">
          <div className="row"><b className="grow">Filled {p.lastFill.filled} of {p.lastFill.tried} fields for {p.provider.name}</b>
            <button className="btn link small" onClick={p.onDismissFill} aria-label="Dismiss fill result">Dismiss</button></div>
          <ul className="small next">
            {c.check > 0 && <li><button className="btn link" onClick={() => setFilter("check")}>{c.check} field{c.check > 1 ? "s" : ""} to check</button> before filling (uncertain match or unreviewed value)</li>}
            {c.missing > 0 && <li><button className="btn link" onClick={() => setFilter("missing")}>{c.missing} value{c.missing > 1 ? "s" : ""} missing</button> in CredFlow. <a href={`${APP_URL}/providers/${p.provider.id}`} target="_blank" rel="noreferrer">Add them in CredFlow</a></li>}
            {c.requiredEmpty > 0 && <li>{c.requiredEmpty} required field{c.requiredEmpty > 1 ? "s" : ""} still empty. <button className="btn link" onClick={p.onHighlight}>Show them on the page</button></li>}
            <li>Look over the page, then go on or submit it yourself. <b>Undo</b> puts {p.lastFill.noUndo ? "typed fields" : "everything"} back.</li>
            {p.lastFill.noUndo > 0 && <li>{p.lastFill.noUndo} choice{p.lastFill.noUndo > 1 ? "s were" : " was"} picked in the page&apos;s own drop-down list. Undo cannot put {p.lastFill.noUndo > 1 ? "those" : "that"} back: change {p.lastFill.noUndo > 1 ? "them" : "it"} on the page if needed.</li>}
          </ul>
        </section>
      )}
      <section className="card" aria-label="Autofill">
        <div className="row wrapx">
          <button className="btn" onClick={p.onScan} disabled={p.busy === "scan"}>{p.busy === "scan" ? "Scanning…" : p.rows.length ? "Scan again" : "Scan form"}</button>
          <button className="btn primary" onClick={() => p.onFill("confirmed")} disabled={!canFill || !c.ready || !!p.busy}
            title="Empty fields with a certain match and a value checked or entered by your team">Fill ready fields ({c.ready})</button>
          <button className="btn" onClick={() => p.onFill("selected")} disabled={!canFill || !p.selected.size || !!p.busy}>Fill selected ({p.selected.size})</button>
          <button className="btn" onClick={p.onUndo} disabled={!p.canUndo || !!p.busy}>Undo</button>
        </div>
        {!p.user.can_fill && <p className="small muted">View-only accounts can scan and review but not fill.</p>}
        {p.blocked && <div className="banner red small" style={{ marginTop: 8 }}>This looks like a signature, attestation or submit page. CredFlow does not fill here.</div>}
        {p.changed && <div className="banner amber small" style={{ marginTop: 8 }} role="status">The form changed. <button className="btn link" onClick={p.onScan}>Scan again</button></div>}
        {p.rows.length > 0 && (
          <>
            <div className="stats" style={{ marginTop: 8 }} aria-label="Counts">
              <div><b>{c.total}</b><span className="small muted">fields</span></div>
              <div><b className="ok">{c.filled}</b><span className="small muted">filled</span></div>
              <div><b>{c.ready}</b><span className="small muted">ready</span></div>
              <div><b className={c.missing ? "err" : ""}>{c.missing}</b><span className="small muted">missing</span></div>
            </div>
            <div className="row small" style={{ marginTop: 6 }}>
              <span className="muted grow">{c.check} to check · {c.hasValue} already have text · {c.requiredEmpty} required still empty</span>
              <button className="btn sm" onClick={p.onHighlight}>Highlight missing</button>
              <button className="btn sm" onClick={p.onClear} title="Remove CredFlow outlines from the page">Clear</button>
            </div>
          </>
        )}
      </section>
      {p.rows.length > 0 && (
        <section className="card" aria-label="Fields on this page">
          <div className="row wrapx" role="tablist" aria-label="Filter fields">
            {FILTERS.map(([k, l]) => <button key={k} role="tab" aria-selected={filter === k} className={"btn sm" + (filter === k ? " primary" : "")} onClick={() => setFilter(k)}>{l}</button>)}
          </div>
          <table style={{ marginTop: 6 }}>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id}>
                  <td style={{ width: 20 }}>{selectable(r) && p.user.can_fill &&
                    <input type="checkbox" aria-label={`Select ${r.field.label || r.field.name}`} style={{ width: 16, height: 16 }} checked={p.selected.has(r.id)}
                      onChange={(e) => { const s = new Set(p.selected); if (e.target.checked) s.add(r.id); else s.delete(r.id); p.setSelected(s); }} />}</td>
                  <td>
                    <button className="btn link fieldname" onClick={() => p.onFocus(r)} title="Show this field on the page">{r.field.label || r.field.name || r.field.id || "Field without a label"}{r.field.required ? " *" : ""}</button>
                    {r.field.section && <div className="small muted">{r.field.section}</div>}
                    {r.match.key && <div className="small">→ {CATALOG[r.match.key].label}{r.match.part ? ` (${r.match.part})` : ""}</div>}
                    {r.value && r.status !== "protected" && <div className="val">{r.profile?.restricted ? "•••• (confirmed)" : r.value}</div>}
                    {r.note && <div className="small muted">{r.note}</div>}
                    {r.field.error && <div className="small err">Page says: {r.field.error}</div>}
                    {r.status === "reveal" && p.user.can_reveal_tin && <button className="btn sm" onClick={() => p.onReveal(r.match.key!)}>Confirm and use</button>}
                    {pickable(r) && (
                      <select aria-label={`Choose from the list for ${r.field.label || r.field.name || "this field"}`} value="" style={{ marginTop: 4, height: 26 }}
                        disabled={!!p.busy} onChange={(e) => e.target.value && p.onPick(r, e.target.value)}>
                        <option value="">Choose from the list…</option>
                        {choices(r).map((o, i) => <option key={i} value={o.value}>{o.text || o.value}</option>)}
                      </select>
                    )}
                    {r.status === "unmatched" && p.user.can_fill && (r.field.name || r.field.id) && (
                      <select aria-label="Map this field to a profile field" defaultValue="" style={{ marginTop: 4, height: 26 }}
                        onChange={(e) => e.target.value && p.onMap(r, e.target.value as FieldKey)}>
                        <option value="">Map to a profile field…</option>
                        {FIELD_KEYS.filter((k) => !CATALOG[k].restricted).map((k) => <option key={k} value={k}>{CATALOG[k].group}: {CATALOG[k].label}</option>)}
                      </select>
                    )}
                  </td>
                  <td style={{ textAlign: "right", width: 92 }}>
                    <span className={"chip " + TONE[r.status]}>{STATUS_TEXT[r.status]}</span>
                    {r.profile?.has_value && r.status !== "protected" && <div style={{ marginTop: 3 }}><TrustChip trust={r.profile.trust} /></div>}
                  </td>
                </tr>
              ))}
              {!shown.length && <tr><td className="small muted">Nothing in this view.</td></tr>}
            </tbody>
          </table>
        </section>
      )}
    </>
  );
}
