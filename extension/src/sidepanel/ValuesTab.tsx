import { useState } from "react";
import { APP_URL } from "../shared/config";
import type { FieldKey } from "../shared/catalog";
import type { ProviderField, ProviderRow } from "../shared/types";
import type { FieldsData } from "./Main";
import { TrustChip } from "./ui";

/** Which tab of the provider page in CredFlow holds each group, for "Add in CredFlow" links. */
const TAB_FOR_GROUP: Record<string, string> = {
  Licenses: "licenses", "Board certification": "licenses", "Practice address": "licenses", "Mailing address": "licenses", "Billing address": "licenses",
  Education: "education", References: "education", Contacts: "education", Malpractice: "documents",
};

/** Manual help on any website: search, click a value to copy it, and see what is still missing. */
export function ValuesTab({ data, provider, revealed, onReveal, canReveal, onCopy }: {
  data: FieldsData | null; provider: ProviderRow | null; revealed: Map<FieldKey, string>; onReveal: (k: FieldKey) => void;
  canReveal: boolean; onCopy: (k: FieldKey) => void;
}) {
  const [copied, setCopied] = useState("");
  const [q, setQ] = useState("");
  const [showMissing, setShowMissing] = useState(false);
  if (!provider) return <section className="card small muted">Choose a provider above to see their values.</section>;
  if (!data) return <section className="card small muted">Loading…</section>;

  const needle = q.trim().toLowerCase();
  const hit = (f: ProviderField) => !needle || `${f.label} ${f.group} ${f.restricted ? "" : f.value}`.toLowerCase().includes(needle);
  const filled = data.fields.filter((f) => f.has_value && hit(f));
  const missing = data.fields.filter((f) => !f.has_value && hit(f));
  const groups = [...new Set(filled.map((f) => f.group))];
  const link = (group: string) => `${APP_URL}/providers/${provider.id}${TAB_FOR_GROUP[group] ? "?tab=" + TAB_FOR_GROUP[group] : ""}`;

  async function copy(k: FieldKey, v: string) {
    try { await navigator.clipboard.writeText(v); setCopied(k); onCopy(k); setTimeout(() => setCopied(""), 1500); } catch { /* clipboard blocked */ }
  }

  return (
    <>
      <section className="card">
        <input aria-label="Search values" placeholder="Search: NPI, license, address, phone…" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="small muted" style={{ marginTop: 6 }}>Click a value to copy it, then paste it into the portal.</div>
      </section>
      {groups.map((g) => (
        <section className="card" key={g}>
          <h3>{g}</h3>
          <div className="list">
            {filled.filter((f) => f.group === g).map((f) => {
              const v = f.restricted ? revealed.get(f.key) : f.value;
              const hidden = f.restricted && !v;
              return (
                <div className="it" key={f.key}>
                  <div className="grow">
                    <div className="small muted">{f.label}</div>
                    {hidden ? <div className="val">{f.masked}</div>
                      : <button className="val copy btn link" style={{ color: "inherit", fontWeight: 600, textAlign: "left", whiteSpace: "normal" }}
                          onClick={() => copy(f.key, v || "")} aria-label={`Copy ${f.label}`} title="Click to copy">{v}</button>}
                    {f.source && <div className="small muted">{f.source}</div>}
                  </div>
                  <div style={{ textAlign: "right" }}>
                    <TrustChip trust={f.trust} />
                    <div style={{ marginTop: 4 }}>
                      {hidden ? canReveal && <button className="btn sm" onClick={() => onReveal(f.key)}>Confirm to use</button>
                        : copied === f.key ? <span className="chip green">Copied</span> : null}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ))}
      {!filled.length && <section className="card small muted">{needle ? "No values match your search." : "No values on file yet."}</section>}
      {missing.length > 0 && (
        <section className="card">
          <div className="row"><h3 className="grow" style={{ margin: 0 }}>Not added yet ({missing.length})</h3>
            <button className="btn link small" onClick={() => setShowMissing(!showMissing)} aria-expanded={showMissing}>{showMissing ? "Hide" : "Show"}</button></div>
          {showMissing && [...new Set(missing.map((f) => f.group))].map((g) => (
            <div key={g} className="small" style={{ marginTop: 6 }}>
              <b>{g}:</b> {missing.filter((f) => f.group === g).map((f) => f.label).join(", ")}{" "}
              <a href={link(g)} target="_blank" rel="noreferrer">Add in CredFlow</a>
            </div>
          ))}
          {!showMissing && <div className="small muted" style={{ marginTop: 4 }}>CredFlow leaves these empty on forms. Add them to the profile when you have them.</div>}
        </section>
      )}
      <p className="small muted">Never shown here: SSN, date of birth and banking details.</p>
    </>
  );
}
