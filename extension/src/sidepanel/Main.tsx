import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { adapterFor } from "../adapters";
import { matchFields } from "../engine/match";
import { buildRows, counts, type Row } from "../engine/plan";
import { api, ApiError, signOut } from "../shared/api";
import type { FieldKey } from "../shared/catalog";
import { APP_URL } from "../shared/config";
import { getPrefs, getRecent, setRecent } from "../shared/session";
import type { FillItem, FillResult, Mapping, Match, PortalMatch, ProviderField, ProviderRow, ScannedField, Session } from "../shared/types";
import { AutofillTab } from "./AutofillTab";
import { clearPage, fillFrame, findTarget, focusField, hasAccess, markPage, requestAccess, scanPage, undoPage, type Target } from "./page";
import { ProviderPicker } from "./ProviderPicker";
import { SettingsTab } from "./SettingsTab";
import { Confirm } from "./ui";
import { ValuesTab } from "./ValuesTab";

export type FieldsData = Awaited<ReturnType<typeof api.fields>>;
type Frame = { frameId: number; path: string; fields: ScannedField[]; matches: Match[]; providerOnPage: string | null };
type Dialog = { title: string; body: React.ReactNode; ok: string; danger?: boolean; run: () => void };
export type Msg = { text: string; tone: "ok" | "err" | "info" } | null;

export function Main({ session }: { session: Session }) {
  const user = session.user;
  const [tab, setTab] = useState<"autofill" | "values" | "settings">("autofill");
  const [online, setOnline] = useState(true);
  const [provider, setProvider] = useState<ProviderRow | null>(null);
  const [data, setData] = useState<FieldsData | null>(null);
  const [enrState, setEnrState] = useState("");
  const [revealed, setRevealed] = useState<Map<FieldKey, string>>(new Map());
  const [target, setTarget] = useState<Target | null>(null);
  const [portal, setPortal] = useState<PortalMatch | null>(null);
  const [access, setAccess] = useState(false);
  const [frames, setFrames] = useState<Frame[]>([]);
  const [results, setResults] = useState<Map<string, FillResult>>(new Map());
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [canUndo, setCanUndo] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState("");
  const [changed, setChanged] = useState(false);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [recent, setRecentList] = useState<ProviderRow[]>([]);
  const [lastFill, setLastFill] = useState<{ filled: number; tried: number; noUndo: number } | null>(null);
  const targetRef = useRef<Target | null>(null);
  const autoRescan = useRef(true);

  const guard = useCallback(async <T,>(key: string, fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(key);
    try {
      const r = await fn();
      setOnline(true);
      return r;
    } catch (e) {
      if (e instanceof ApiError && e.status === 0) setOnline(false);
      setMsg({ text: (e as Error).message, tone: "err" });
      return undefined;
    } finally { setBusy(""); }
  }, []);

  const adapter = adapterFor(portal?.portal?.adapter);
  const mappings: Mapping[] = useMemo(() => [
    ...(portal?.mappings || []),
    ...Object.entries(adapter.knownFields).map(([fid, key], i) => ({ id: -1 - i, portal_id: 0, page: "", field_id: fid, field_label: "", profile_field: key, status: "approved" })),
  ], [portal, adapter]);

  // ---------- which page ----------
  const refreshTarget = useCallback(async () => {
    const t = await findTarget();
    const old = targetRef.current;
    targetRef.current = t;
    setTarget(t);
    if (!t) { setPortal(null); return; }
    if (!old || old.url !== t.url || old.tabId !== t.tabId) {
      setFrames([]); setResults(new Map()); setSelected(new Set()); setChanged(false); setCanUndo(false); setLastFill(null);
    }
    const m = await guard("portal", () => api.matchPortal(t.url));
    if (m) setPortal(m);
    setAccess(await hasAccess(t.origin));
  }, [guard]);

  useEffect(() => {
    getPrefs().then((p) => { autoRescan.current = p.autoRescan !== false; });
    void refreshTarget();
    const onAct = () => void refreshTarget();
    const onUpd = (_id: number, info: { url?: string; status?: string }) => { if (info.url || info.status === "complete") void refreshTarget(); };
    chrome.tabs.onActivated.addListener(onAct);
    chrome.tabs.onUpdated.addListener(onUpd);
    const goOnline = () => setOnline(true), goOffline = () => setOnline(false);
    addEventListener("online", goOnline); addEventListener("offline", goOffline);
    return () => {
      chrome.tabs.onActivated.removeListener(onAct); chrome.tabs.onUpdated.removeListener(onUpd);
      removeEventListener("online", goOnline); removeEventListener("offline", goOffline);
    };
  }, [refreshTarget]);

  // ---------- provider ----------
  const loadFields = useCallback(async (p: ProviderRow, st: string) => {
    const d = await guard("fields", () => api.fields(p.id, st));
    if (d) setData(d);
  }, [guard]);

  async function chooseProvider(p: ProviderRow | null, state?: string, restoring = false) {
    // Drop everything about the previous provider before showing the next one.
    setData(null); setRevealed(new Map()); setResults(new Map()); setSelected(new Set()); setMsg(null); setLastFill(null);
    if (targetRef.current && access && !restoring) await clearPage(targetRef.current.tabId);
    const st = state ?? p?.state ?? "";
    setProvider(p);
    setEnrState(st);
    await setRecent(p, st);
    setRecentList((await getRecent()).list);
    if (p) {
      if (!restoring) void api.activity({ event: "provider", provider_id: p.id });
      await loadFields(p, st);
    }
  }

  // Reopening the panel keeps the provider you were working on (until lock or sign-out).
  useEffect(() => {
    void getRecent().then((r) => {
      setRecentList(r.list);
      if (r.current) void chooseProvider(r.current, r.state, true);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const profile = useMemo(() => new Map<FieldKey, ProviderField>((data?.fields || []).map((f) => [f.key, f])), [data]);

  // ---------- scan ----------
  const fillAllowed = !!portal?.portal?.fill_allowed && portal.status === "allowed";
  const blocked = frames.some((f) => adapter.blockedPaths.some((re) => re.test(f.path)));

  const scan = useCallback(async (quiet = false) => {
    const t = targetRef.current;
    if (!t) return;
    const res = await guard("scan", async () => {
      const raw = await scanPage(t.tabId);
      return raw.map((fr) => {
        const { matches, staleMappings } = matchFields(fr.fields, mappings);
        staleMappings.forEach((s) => s.id > 0 && void api.mappingResult(s.id, false, s.label));
        return { frameId: fr.frameId, path: fr.path, fields: fr.fields, matches, providerOnPage: fr.providerOnPage };
      });
    });
    if (!res) return;
    setFrames(res);
    setChanged(false);
    const all = res.flatMap((f) => f.fields);
    if (!quiet) setMsg({ text: all.length ? `Found ${all.length} fields.` : "No form fields found on this page.", tone: "info" });
    void api.activity({ event: "scan", provider_id: provider?.id, portal_id: portal?.portal?.id, host: t.host, filled: 0,
      skipped: 0, missing: res.reduce((n, f) => n + f.matches.filter((m) => !m.key).length, 0) });
  }, [guard, mappings, provider, portal]);

  // dynamic and multi-step forms: the content script says when the visible fields change
  useEffect(() => {
    const onMsg = (m: { type?: string }, sender: chrome.runtime.MessageSender) => {
      if (sender.id !== chrome.runtime.id || !sender.tab || sender.tab.id !== targetRef.current?.tabId) return;
      if (m?.type === "credflow:form-changed") {
        setChanged(true);
        if (autoRescan.current && frames.length) void scan(true);
      }
    };
    chrome.runtime.onMessage.addListener(onMsg);
    return () => chrome.runtime.onMessage.removeListener(onMsg);
  }, [scan, frames.length]);

  // re-match without rescanning when mappings change
  useEffect(() => {
    setFrames((fs) => fs.map((f) => ({ ...f, matches: matchFields(f.fields, mappings).matches })));
  }, [mappings]);

  // Read the form on its own once a provider is chosen on an allowed portal (reading only; filling always needs a click).
  const autoKey = target && access && fillAllowed && provider && data ? `${target.tabId}|${target.url}|${provider.id}` : "";
  const autoDone = useRef("");
  useEffect(() => {
    if (!autoKey || autoDone.current === autoKey || frames.length || !autoRescan.current) return;
    autoDone.current = autoKey;
    const t = setTimeout(() => void scan(true), 400);
    return () => clearTimeout(t);
  }, [autoKey, frames.length, scan]);

  const onCredflow = !!target && (target.origin === safeOrigin(APP_URL) || /^CredFlow AI/.test(target.title));

  const rows: Row[] = useMemo(() => buildRows(frames, profile, revealed, results), [frames, profile, revealed, results]);
  const c = counts(rows);

  // ---------- fill ----------
  /** Two separate confirmations: replacing text already on the page, and mixing a second provider into one application. */
  /** picked: one field where the employee chose the value from the page's own list. */
  async function fill(mode: "confirmed" | "selected", ok: { replace?: boolean; mix?: boolean } = {}, picked?: { row: Row; value: string }) {
    const t = targetRef.current;
    if (!t || !provider || !data) return;
    const chosen = picked ? [{ ...picked.row, value: picked.value, status: picked.row.field.hasValue ? "has_value" as const : picked.row.status }]
      : rows.filter((r) => r.value && (mode === "confirmed" ? r.autoFill : selected.has(r.id) && r.status !== "filled"));
    if (!chosen.length) { setMsg({ text: mode === "confirmed" ? "Nothing is ready to fill. Check the list below." : "Select fields first.", tone: "info" }); return; }
    const overwrite = chosen.filter((r) => r.status === "has_value");
    if (overwrite.length && !ok.replace) {
      setDialog({ title: `Replace text in ${overwrite.length} field${overwrite.length > 1 ? "s" : ""}?`, ok: "Replace", danger: true,
        body: <>These fields already have text on the page: {overwrite.map((r) => r.field.label || r.field.name).join(", ")}. Undo puts the old text back.</>,
        run: () => void fill(mode, { ...ok, replace: true }, picked) });
      return;
    }
    const trust = Object.fromEntries([...profile.values()].map((f) => [f.key, f.trust]));
    const byFrame = new Map<number, FillItem[]>();
    for (const r of chosen) {
      const list = byFrame.get(r.frameId) || [];
      list.push({ uid: r.field.uid, value: r.value, key: r.match.key!, label: r.profile?.label || r.match.key!, overwrite: r.status === "has_value", part: r.match.part });
      byFrame.set(r.frameId, list);
    }
    const out = await guard("fill", async () => {
      const merged = new Map(results);
      for (const [frameId, items] of byFrame) {
        const r = await fillFrame(t.tabId, frameId, items, { id: provider.id, name: provider.name }, trust, !!ok.mix);
        if (r.conflict) return { conflict: r.conflict };
        r.results.forEach((x) => merged.set(`${frameId}:${x.uid}`, x));
      }
      return { merged };
    });
    if (!out) return;
    if ("conflict" in out) {
      setDialog({ title: "Another provider's values are on this page", ok: `Fill for ${provider.name}`, danger: true,
        body: <>This page already has values CredFlow filled for a different provider. Filling now would mix two providers in one application. Undo the earlier fill or start a new application unless you are sure.</>,
        run: () => void fill(mode, { ...ok, mix: true }, picked) });
      return;
    }
    setResults(out.merged);
    const done = chosen.filter((r) => out.merged.get(r.id)?.ok);
    setCanUndo(done.length > 0 || canUndo);
    setSelected(new Set());
    setMsg(null);
    setLastFill({ filled: done.length, tried: chosen.length, noUndo: done.filter((r) => out.merged.get(r.id)?.noUndo).length });
    void api.activity({ event: "fill", provider_id: provider.id, portal_id: portal?.portal?.id, host: t.host, filled: done.length,
      skipped: chosen.length - done.length, missing: c.missing, fields: [...new Set(done.map((r) => r.match.key!))] });
    new Set(done.map((r) => r.match.mappingId).filter((id): id is number => !!id && id > 0)).forEach((id) => void api.mappingResult(id, true, ""));
  }

  async function undo() {
    const t = targetRef.current;
    if (!t) return;
    const n = await guard("undo", () => undoPage(t.tabId));
    if (n === undefined) return;
    setResults(new Map());
    setCanUndo(false);
    setLastFill(null);
    setMsg({ text: n ? `Put back ${n} field${n > 1 ? "s" : ""} as they were.` : "Nothing to undo.", tone: "info" });
    void api.activity({ event: "undo", provider_id: provider?.id, portal_id: portal?.portal?.id, host: t.host, filled: n });
  }

  async function highlight() {
    const t = targetRef.current;
    if (!t) return;
    let n = 0;
    for (const fr of frames) {
      const list = rows.filter((r) => r.frameId === fr.frameId).flatMap((r) => {
        if (r.status === "missing" || (r.field.required && !r.field.hasValue && r.status === "unmatched"))
          return [{ uid: r.field.uid, color: "#DC2626", style: "dashed" as const, title: `CredFlow: ${r.note || "needs a value"}` }];
        if (r.status === "check" || r.status === "cant_format" || r.status === "reveal")
          return [{ uid: r.field.uid, color: "#7C3AED", style: "dashed" as const, title: `CredFlow: check this field. ${r.note}` }];
        return [];
      });
      n += (await guard("mark", () => markPage(t.tabId, fr.frameId, list))) || 0;
    }
    setMsg({ text: n ? `Marked ${n} fields on the page: red dashed = missing, purple dashed = check.` : "No missing or uncertain fields to mark.", tone: "info" });
    void api.activity({ event: "highlight", provider_id: provider?.id, host: t.host, missing: n });
  }

  function reveal(key: FieldKey) {
    if (!provider) return;
    const label = profile.get(key)?.label || key;
    setDialog({ title: `Use the ${label}?`, ok: `Send ${label} to this form`,
      body: <>The {label} is restricted. Confirm that this form needs it. CredFlow records who used it and when. It stays in this panel&apos;s memory only.</>,
      run: async () => {
        const r = await guard("reveal", () => api.reveal(provider.id, key, enrState));
        if (r) setRevealed((m) => new Map(m).set(key, r.value));
      } });
  }

  async function saveMapping(row: Row, key: FieldKey) {
    const p = portal?.portal;
    if (!p) return;
    const r = await guard("map", () => api.saveMapping({ portal_id: p.id, page: frames.find((f) => f.frameId === row.frameId)?.path || "",
      field_id: row.field.name || row.field.id, field_label: row.field.label, profile_field: key }));
    if (!r) return;
    setMsg({ text: r.status === "approved" ? "Mapping saved and approved." : "Mapping saved. A manager approves it before it is used for everyone.", tone: "ok" });
    if (r.status === "approved" && targetRef.current) {
      const m = await guard("portal", () => api.matchPortal(targetRef.current!.url));
      if (m) setPortal(m);
    }
  }

  async function allowSite() {
    const t = targetRef.current;
    if (!t) return;
    const ok = await requestAccess(t.origin);
    setAccess(ok);
    if (ok) void scan();
  }

  async function lockNow() {
    await signOut(); // ends the session on the server and clears it here; every open panel sees the change
  }

  const ends = new Date(session.expiresAt);
  return (
    <div>
      <header className="top">
        <div className="logo"><img src="icons/icon32.png" alt="" /> CredFlow</div>
        <span className="small" title={online ? "Connected to CredFlow" : "CredFlow cannot be reached"}><span className={"dot " + (online ? "on" : "off")} />{online ? "Connected" : "Offline"}</span>
        <div className="grow" />
        <div className="who">{user.name}<br /><span title="Sign-in ends">until {ends.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span></div>
        <button onClick={lockNow} title="Sign out of the extension now">Lock</button>
      </header>
      <nav className="tabs" role="tablist" aria-label="CredFlow sections">
        {([["autofill", "Autofill"], ["values", "Provider values"], ["settings", "Settings"]] as const).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>
        ))}
      </nav>
      <main className="wrap">
        <ProviderPicker provider={provider} onPick={chooseProvider} data={data} enrState={enrState}
          onState={(s) => { setEnrState(s); setRevealed(new Map()); void setRecent(provider, s); if (provider) void loadFields(provider, s); }}
          recent={recent} onRecent={(p) => void chooseProvider(p)} restricted={user.restricted} />
        {msg && <div className={"banner " + (msg.tone === "err" ? "red" : msg.tone === "ok" ? "teal" : "gray")} role={msg.tone === "err" ? "alert" : "status"}>
          {msg.text} <button className="btn link small" onClick={() => setMsg(null)} aria-label="Dismiss message">Dismiss</button></div>}
        {tab === "autofill" && (
          <AutofillTab user={user} target={target} portal={portal} access={access} fillAllowed={fillAllowed} blocked={blocked}
            provider={provider} dataLoaded={!!data} rows={rows} counts={c} busy={busy} changed={changed} canUndo={canUndo}
            selected={selected} setSelected={setSelected} adapter={`${adapter.id} v${adapter.version}`}
            onCredflow={onCredflow} lastFill={lastFill} onDismissFill={() => setLastFill(null)}
            onAllow={allowSite} onScan={() => void scan()} onFill={(m) => void fill(m)} onPick={(r, v) => void fill("selected", {}, { row: r, value: v })} onUndo={() => void undo()} onHighlight={() => void highlight()}
            onClear={() => target && void clearPage(target.tabId)} onReveal={reveal} onMap={saveMapping}
            onFocus={(r) => target && void focusField(target.tabId, r.frameId, r.field.uid)} />
        )}
        {tab === "values" && <ValuesTab data={data} provider={provider} revealed={revealed} onReveal={reveal} canReveal={user.can_reveal_tin}
          onCopy={(key) => provider && void api.activity({ event: "copy", provider_id: provider.id, fields: [key] })} />}
        {tab === "settings" && <SettingsTab session={session} onSignOut={() => void signOut()} />}
      </main>
      <Confirm open={!!dialog} title={dialog?.title || ""} okText={dialog?.ok || "OK"} danger={dialog?.danger}
        onCancel={() => setDialog(null)} onOk={() => { const d = dialog; setDialog(null); d?.run(); }}>{dialog?.body}</Confirm>
    </div>
  );
}

function safeOrigin(u: string): string {
  try { return new URL(u).origin; } catch { return ""; }
}
