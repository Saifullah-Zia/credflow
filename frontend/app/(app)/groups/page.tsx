"use client";
import Link from "next/link";
import { useState } from "react";
import { NpiChecks } from "@/components/npicheck";
import { api, useApi } from "@/lib/api";
import { useApp } from "@/lib/app-context";
import { ErrorBox, fmtDate, Loading } from "@/lib/ui";

type Form = { id?: number; name: string; npi: string; tin: string; address: string; state: string; taxonomy: string };
type Tax = { code: string; desc: string; primary: boolean };
type Loc = { label: string; text: string; state: string };
const EMPTY: Form = { name: "", npi: "", tin: "", address: "", state: "", taxonomy: "" };
const CODE = /\b\d{3}[0-9A-Z]{6}X\b/i;

/** Saved text "CODE Name (primary); CODE Name" to a list. Also reads the older formats. */
function parseTax(text: string): Tax[] {
  return (text || "").split(/;\s*/).map((t) => t.trim()).filter(Boolean).map((t) => {
    const code = (t.match(CODE)?.[0] || "").toUpperCase();
    const primary = /primary/i.test(t);
    const desc = t.replace(CODE, "").replace(/\(group:[^)]*\)/i, "").replace(/[–—-]?\s*\(?primary\)?/i, "").trim();
    return { code, desc, primary };
  });
}
const taxText = (list: Tax[]) => list.map((t) => `${t.code} ${t.desc}`.trim() + (t.primary ? " (primary)" : "")).join("; ");

/** Taxonomy list from an NPPES record (taxonomies plus group taxonomies such as 193200000X). */
function nppesTax(reg: any): Tax[] {
  if (!reg?.taxonomies) return [];
  const out: Tax[] = [];
  const seen = new Set<string>();
  const add = (t: Tax) => { if (t.code && !seen.has(t.code)) { seen.add(t.code); out.push(t); } };
  [...reg.taxonomies].sort((a: any, b: any) => Number(b.primary) - Number(a.primary)).forEach((t: any) => add({ code: t.code, desc: t.desc, primary: !!t.primary }));
  reg.taxonomies.forEach((t: any) => { const g = (t.group || "").trim(); if (g) { const code = g.split(" ")[0]; add({ code, desc: g.slice(code.length).replace(/^[\s-]+/, ""), primary: false }); } });
  return out;
}
function nppesLocs(reg: any): Loc[] {
  if (!reg) return [];
  const all = [{ label: "Practice location", a: reg.location }, ...(reg.other_locations || []).map((a: any) => ({ label: "Other practice location", a })), { label: "Mailing address", a: reg.mailing }]
    .filter((x) => x.a?.text);
  const seen = new Set<string>();
  return all.filter((x) => !seen.has(x.a.text) && seen.add(x.a.text)).map((x) => ({ label: x.label, text: x.a.text, state: x.a.state }));
}

function TaxonomyList({ list }: { list: Tax[] }) {
  if (!list.length) return <span className="muted">Not added</span>;
  return (
    <div style={{ display: "grid", gap: 4 }}>
      {list.map((t) => (
        <div key={t.code + t.desc}><span className="chip gray" style={{ fontFamily: "monospace", fontSize: 12 }}>{t.code || "No code"}</span> {t.desc}
          {t.primary && <> <span className="chip teal" style={{ fontSize: 11 }}>Primary</span></>}</div>
      ))}
    </div>
  );
}

function TaxonomyPicker({ value, onChange, nppes }: { value: string; onChange: (v: string) => void; nppes: Tax[] }) {
  const saved = parseTax(value);
  const all = [...nppes, ...saved.filter((s) => !nppes.some((n) => n.code === s.code))];
  const on = (c: string) => saved.some((s) => s.code === c);
  const [code, setCode] = useState("");
  const [desc, setDesc] = useState("");
  const toggle = (t: Tax, yes: boolean) => onChange(taxText(yes ? all.filter((x) => x.code === t.code || on(x.code)) : saved.filter((s) => s.code !== t.code)));
  function add() {
    const c = code.trim().toUpperCase();
    if (!CODE.test(c)) return;
    onChange(taxText([...saved.filter((s) => s.code !== c), { code: c, desc: desc.trim(), primary: false }]));
    setCode(""); setDesc("");
  }
  return (
    <div>
      {all.length ? (
        <div className="card" style={{ padding: 4 }}>
          {all.map((t) => (
            <label key={t.code + t.desc} style={{ display: "flex", gap: 10, alignItems: "center", padding: "8px 10px", cursor: "pointer", borderBottom: "1px solid var(--line)" }}>
              <input type="checkbox" checked={on(t.code)} onChange={(e) => toggle(t, e.target.checked)} style={{ width: 18, height: 18, accentColor: "#0F766E" }} />
              <span className="chip gray" style={{ fontFamily: "monospace", fontSize: 12 }}>{t.code}</span>
              <span className="grow">{t.desc}</span>
              {t.primary && <span className="chip teal" style={{ fontSize: 11 }}>Primary in NPPES</span>}
              {!nppes.some((n) => n.code === t.code) && nppes.length > 0 && <span className="chip amber" style={{ fontSize: 11 }}>Not in NPPES</span>}
            </label>
          ))}
        </div>
      ) : <p className="small muted" style={{ margin: 0 }}>Click <b>Fill from NPPES</b> to see the taxonomies listed for this NPI, or add a code below.</p>}
      <div className="btns" style={{ marginTop: 8 }}>
        <input aria-label="Taxonomy code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="Code, e.g. 363LP0808X" style={{ width: 200 }} />
        <input aria-label="Taxonomy name" value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="Name (optional)" style={{ flex: 1 }} />
        <button type="button" className="btn sm" disabled={!CODE.test(code.trim())} onClick={add}>Add code</button>
      </div>
    </div>
  );
}

export default function Groups() {
  const { toast } = useApp();
  const { data, error, reload } = useApi<any[]>("/groups");
  const [form, setForm] = useState<Form | null>(null);
  const [found, setFound] = useState("");
  const [busy, setBusy] = useState("");
  const [locs, setLocs] = useState<Loc[]>([]);
  const [tax, setTax] = useState<Tax[]>([]);

  function open(f: Form | null, reg: any = null) {
    setForm(f); setFound(""); setLocs(nppesLocs(reg)); setTax(nppesTax(reg));
  }
  async function lookup() {
    if (!form || !/^\d{10}$/.test(form.npi.trim())) return toast("Enter the 10 digit group NPI first", true);
    setBusy("lookup"); setFound("");
    try {
      const r = await api(`/nppes/${form.npi.trim()}`);
      if (!r.found) return setFound(r.message);
      if (r.type !== "organization") return setFound(`NPI ${r.npi} belongs to a person (${r.name}). A group needs an organization NPI (Type 2).`);
      const list = nppesTax(r);
      setTax(list); setLocs(nppesLocs(r));
      setForm({ ...form, name: form.name || r.name, address: form.address || r.location.text, state: form.state || r.location.state,
        taxonomy: form.taxonomy || taxText(list) });
      setFound(`Found ${r.name} in NPPES (${r.status}). Empty boxes were filled in. Anything you already typed was kept.`);
    } catch (e: any) { toast(e.message, true); } finally { setBusy(""); }
  }
  async function save() {
    if (!form) return;
    setBusy("save");
    try {
      const { id, ...body } = form;
      const g = await api(id ? `/groups/${id}` : "/groups", { method: id ? "PATCH" : "POST", body });
      toast(id ? "Changes saved" : "Group added");
      open(null);
      if (g.npi) await api(`/groups/${g.id}/verify-npi`, { method: "POST" }).catch(() => {});
      reload();
    } catch (e: any) { toast(e.message, true); } finally { setBusy(""); }
  }
  async function verify(g: any) {
    setBusy("v" + g.id);
    try { await api(`/groups/${g.id}/verify-npi`, { method: "POST" }); reload(); } catch (e: any) { toast(e.message, true); } finally { setBusy(""); }
  }
  async function del(g: any) {
    if (!confirm(`Delete the group ${g.name}?`)) return;
    try { await api(`/groups/${g.id}`, { method: "DELETE" }); toast("Group deleted"); reload(); } catch (e: any) { toast(e.message, true); }
  }

  if (error) return <ErrorBox error={error} retry={reload} />;
  if (!data) return <Loading />;
  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form!, [k]: e.target.value });

  const editor = form && (
    <>
      <div className="pad grid g3">
        <div className="field"><label htmlFor="gnpi">Group NPI (10 digits)</label>
          <div className="btns"><input id="gnpi" value={form.npi} onChange={set("npi")} inputMode="numeric" placeholder="1750290110" style={{ flex: 1 }} />
            <button className="btn" disabled={busy === "lookup"} onClick={lookup}>{busy === "lookup" ? "Looking up…" : "Fill from NPPES"}</button></div>
        </div>
        <div className="field"><label htmlFor="gname">Legal name *</label><input id="gname" value={form.name} onChange={set("name")} placeholder="Same as on the IRS letter" /></div>
        <div className="field"><label htmlFor="gtin">Tax ID (EIN)</label><input id="gtin" value={form.tin} onChange={set("tin")} placeholder="9 digits" /></div>
        <div className="field" style={{ gridColumn: "span 2" }}><label htmlFor="gaddr">Practice address</label>
          <input id="gaddr" value={form.address} onChange={set("address")} placeholder="Street, suite, city, state, ZIP" />
          <span className="small muted">You can type any address. What you type here is what gets saved.</span>
          {locs.length > 0 && (
            <div style={{ marginTop: 6 }}>
              <span className="small muted">Addresses in NPPES:</span>
              <div className="btns" style={{ marginTop: 4, flexWrap: "wrap" }}>{locs.map((l) => (
                <button key={l.text} type="button" className="btn sm" disabled={form.address === l.text}
                  onClick={() => setForm({ ...form, address: l.text, state: form.state || l.state })}>{form.address === l.text ? "✓ " : "Use "}{l.label.toLowerCase()}: {l.text}</button>))}</div>
            </div>
          )}
        </div>
        <div className="field"><label htmlFor="gst">State</label><input id="gst" value={form.state} onChange={set("state")} maxLength={2} placeholder="MD" /></div>
        <div className="field" style={{ gridColumn: "span 3" }}><label>Taxonomies</label>
          <span className="small muted" style={{ marginBottom: 6 }}>Tick the ones this group uses with payers.</span>
          <TaxonomyPicker value={form.taxonomy} onChange={(v) => setForm({ ...form, taxonomy: v })} nppes={tax} /></div>
      </div>
      {found && <div className="pad" style={{ paddingTop: 0 }}><div className="email">{found}</div></div>}
      <div className="pad btns" style={{ borderTop: "1px solid var(--line)" }}>
        <button className="btn" onClick={() => open(null)}>Cancel</button>
        <button className="btn primary" disabled={busy === "save"} onClick={save}>{busy === "save" ? "Saving…" : form.id ? "Save changes" : "Add group"}</button>
      </div>
    </>
  );

  return (
    <>
      <div className="pagehead">
        <div><h1>Groups &amp; practices</h1><p className="sub">The group NPI and Tax ID your providers bill under. Both go on every payer application.</p></div>
        {!form && <button className="btn primary" onClick={() => open({ ...EMPTY })}>+ Add group</button>}
      </div>

      {form && !form.id && (
        <section className="card">
          <div className="head"><h3>Add group</h3><span className="small muted">Enter the group NPI and click Fill from NPPES.</span></div>
          {editor}
        </section>
      )}

      {data.map((g) => {
        const editing = form?.id === g.id;
        const saved = parseTax(g.taxonomy);
        const reg = g.npi_check?.registry;
        const missing = nppesTax(reg).filter((t) => !saved.some((s) => s.code === t.code));
        return (
          <section className="card" key={g.id} style={editing ? { outline: "2px solid #0F766E" } : undefined}>
            <div className="head">
              <div><h3 style={{ margin: 0 }}>{g.name}</h3>
                <div className="small muted">Group NPI {g.npi || "not added"} · Tax ID {g.tin || "not added"} · {g.providers.length} provider{g.providers.length === 1 ? "" : "s"}</div></div>
              {!editing && (
                <div className="btns">
                  {g.npi_verified_at ? <span className="chip green">Checked in NPPES {fmtDate(g.npi_verified_at)}</span> : <span className="chip amber">Not checked yet</span>}
                  <button className="btn sm" disabled={!g.npi || busy === "v" + g.id} onClick={() => verify(g)}>{busy === "v" + g.id ? "Checking…" : "Check again"}</button>
                  <button className="btn sm primary" onClick={() => open({ id: g.id, name: g.name, npi: g.npi, tin: g.tin, address: g.address, state: g.state, taxonomy: g.taxonomy }, reg)}>Edit</button>
                  <button className="btn sm danger" onClick={() => del(g)}>Delete</button>
                </div>
              )}
              {editing && <span className="chip teal">Editing</span>}
            </div>
            {editing ? editor : (
              <div className="pad">
                <div className="kv">
                  <div><span>Practice address</span><b>{g.address || "Not added"}</b>{g.state && <div className="small muted">State: {g.state}</div>}</div>
                  <div><span>Taxonomies</span><TaxonomyList list={saved} />
                    {missing.length > 0 && (
                      <div className="small" style={{ marginTop: 6, color: "#B45309" }}>
                        NPPES lists {missing.length} more for this NPI.{" "}
                        <button className="btn sm" onClick={() => open({ id: g.id, name: g.name, npi: g.npi, tin: g.tin, address: g.address, state: g.state, taxonomy: g.taxonomy }, reg)}>Review</button>
                      </div>
                    )}
                  </div>
                  <div><span>Providers in this group</span><b>{g.providers.length ? g.providers.map((p: any, i: number) => <span key={p.id}>{i ? ", " : ""}<Link href={"/providers/" + p.id}>{p.name}</Link></span>) : "None yet. Pick this group on a provider's profile."}</b></div>
                </div>
                {g.npi_check && <NpiChecks check={g.npi_check} collapsible />}
              </div>
            )}
          </section>
        );
      })}
      {!data.length && !form && <section className="card"><div className="empty">No groups yet. Click <b>+ Add group</b> and enter the group NPI.</div></section>}
    </>
  );
}
