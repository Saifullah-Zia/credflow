"use client";
import { createContext, useContext, useEffect } from "react";

export type User = { id: number; email: string; name: string; role: string; mfa_enabled: boolean; mfa_required: boolean; must_change_password?: boolean };
export type Playbook = {
  type: string; channel: string; portal: string; verified: boolean; prereq: string[]; forms: string[]; docs: string[];
  steps: string[]; timeline: string; followup: string; recred: string; followup_days: number;
  contacts?: string; special?: string; specialty_notes?: string; verified_on?: string | null; verified_by?: string; source?: string; stale?: boolean;
  edited?: boolean; updated_by?: string; updated_at?: string | null;
};
export type Meta = {
  payers: string[]; payer_info: { all?: boolean; not_in?: string[]; states?: string[]; group?: boolean }[]; stages: string[]; stage_order: number[]; payer_status: Record<string, string>; playbooks: Playbook[]; step_owners: string[]; medicaid_states: Record<string, [string, string]>;
  doc_types: string[]; models: Record<string, { id: string; name: string; in: number; out: number }>; ai_live: boolean;
  settings: Record<string, string>; model_name: string; pending_followups: number; my_tasks: number;
  email_live: boolean; email_from: string; payer_emails: string[];
  disclosure_questions: [string, string][]; cds_states: string[];
  apply_steps: Record<string, string[]>; payer_links: Record<string, { label: string; url: string }[]>;
  roles: Record<string, string>; provider_access: "all" | "assigned"; restricted: boolean;
};

export type Ctx = {
  user: User;
  meta: Meta;
  reloadMeta: () => Promise<void>;
  setUser: (u: User) => void;
  toast: (msg: string, error?: boolean) => void;
  setCrumbs: (c: React.ReactNode) => void;
};

export const AppContext = createContext<Ctx | null>(null);

export function useApp(): Ctx {
  const c = useContext(AppContext);
  if (!c) throw new Error("useApp outside AppShell");
  return c;
}

/** Show breadcrumbs in the top bar while this page is open. `key` should change when the crumbs change. */
export function useCrumbs(node: React.ReactNode, key: string) {
  const { setCrumbs } = useApp();
  useEffect(() => {
    setCrumbs(node);
    return () => setCrumbs(null);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
}
