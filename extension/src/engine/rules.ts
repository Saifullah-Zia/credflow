import type { FieldKey } from "../shared/catalog";

/**
 * Deterministic field rules. Input is normalized text (see text.normalize): a label, or a section heading plus label.
 * Order matters: specific credentials first, generic address and contact words last.
 */

type Family = "practice" | "mailing" | "billing";
export function addressFamily(ctx: string): Family {
  if (/\bmail(ing)?\b|correspondence/.test(ctx)) return "mailing";
  if (/\bbilling\b|\bremit|pay to|payment address/.test(ctx)) return "billing";
  return "practice";
}

const EXPIRY = /expir|exp date|\bexp\b|valid (thru|through|until)|end date|renewal date/;
const START = /\bstart|\bfrom\b|\bbegin|commence/;
const END = /\bend\b|\bto\b|complet|\bthrough\b|graduat|finish/;

/** Labels that mean nothing without their section ("Number", "Expiration date", "City"). */
export const GENERIC = /^(number|no|id|number number|state|name|type|expiration( date)?|exp date|expires|expiration|issue date|date issued|issued|start date|end date|from|to|phone|phone number|telephone|email|email address|fax|city|zip|zip code|postal code|address|street|street address|specialty|program|degree|date)$/;

export function classify(text: string, ctx: string): FieldKey | null {
  const t = text;
  const fam = addressFamily(ctx || t);
  // identifiers
  if (/\bnpi\b|national provider identifier/.test(t)) {
    if (/(group|organi[sz]ation|type 2|type ii|entity|billing)/.test(t)) return "group_npi";
    return "npi";
  }
  if (/taxonomy/.test(t)) return "taxonomy";
  if (/\b(tin|tax ?id|ein|fein|federal tax|employer identification|tax identification)\b/.test(t)) return "tin";
  if (/caqh/.test(t)) return "caqh_id";
  if (/\bptan\b|medicare (provider )?(number|id|identifier)/.test(t)) return "medicare_ptan";
  if (/medicaid (provider )?(number|id|identifier)/.test(t)) return "medicaid_id";
  // registrations and licenses
  if (/\bdea\b/.test(t)) return EXPIRY.test(t) ? "dea_expiry" : /\bstate\b/.test(t) ? null : "dea_number";
  if (/\bcds\b|controlled (dangerous )?substance|\bcsr\b/.test(t)) return EXPIRY.test(t) ? "cds_expiry" : /\b(number|no|id)\b/.test(t) || !/\bstate\b/.test(t) ? "cds_number" : null;
  if (/\bboard\b/.test(t) && !/board of (medicine|medical|physicians|osteopath|nursing|licensure)|licensing board|state board/.test(t)) {
    if (EXPIRY.test(t)) return "board_expiry";
    if (/specialt/.test(t)) return "board_specialty";
    if (/(number|certificate|cert number|\bid\b)/.test(t)) return "board_number";
    if (/(certif|board name|certifying|name)/.test(t)) return "board_name";
    return null;
  }
  if (/licen[cs]/.test(t)) {
    if (EXPIRY.test(t)) return "license_expiry";
    if (/issue|original|effective/.test(t)) return "license_issued";
    if (/\b(number|no|num|id)\b/.test(t)) return "license_number"; // "State license number"
    if (/\bstate\b|jurisdiction|issuing/.test(t)) return "license_state";
    if (/type|status|class|category|verif/.test(t)) return null;
    return "license_number";
  }
  // malpractice
  if (/malpractice|liability|professional insurance|insurance carrier|\binsurer\b|\bcarrier\b|coverage|insurance/.test(t)) {
    if (EXPIRY.test(t)) return "malpractice_expiry";
    if (/policy/.test(t)) return /(number|no|\bid\b)/.test(t) || /policy$/.test(t) ? "malpractice_policy" : null;
    if (/limit|amount|per (claim|occurrence)|aggregate/.test(t)) return "malpractice_limits";
    if (/carrier|insurer|company|insurance name|name/.test(t)) return "malpractice_carrier";
    return null;
  }
  if (/policy (number|no|id)/.test(t)) return "malpractice_policy";
  // education
  if (/\bresidency\b/.test(t)) {
    if (START.test(t)) return "residency_start";
    if (END.test(t)) return "residency_end";
    if (/program|specialt/.test(t)) return "residency_program";
    if (/hospital|institution|name|facility|location/.test(t) || /residency$/.test(t)) return "residency_name";
    return null;
  }
  if (/\bfellowship\b/.test(t)) {
    if (START.test(t)) return "fellowship_start";
    if (END.test(t)) return "fellowship_end";
    if (/program|specialt/.test(t)) return "fellowship_program";
    if (/hospital|institution|name|facility|location/.test(t) || /fellowship$/.test(t)) return "fellowship_name";
    return null;
  }
  if (/medical school|school name|professional school|\bschool\b|medical education/.test(t)) {
    if (/degree/.test(t)) return "school_degree";
    if (/graduat|complet|end date|date/.test(t)) return "school_grad";
    if (/name|school$|institution|attended/.test(t)) return "school_name";
    return null;
  }
  if (/graduation date|date of graduation/.test(t)) return "school_grad";
  // people
  if (/credentialing contact|contact person|office manager|primary contact|credentialing (coordinator|specialist)/.test(t)) {
    if (/phone|telephone/.test(t)) return "contact_phone";
    if (/e ?mail/.test(t)) return "contact_email";
    if (/name|contact$|person$|manager$/.test(t)) return "contact_name";
    return null;
  }
  if (/\breference\b/.test(t)) {
    const n = /(\b2\b|two|second)/.test(t) ? 2 : 1;
    if (/phone|telephone/.test(t)) return `ref${n}_phone` as FieldKey;
    if (/e ?mail/.test(t)) return `ref${n}_email` as FieldKey;
    if (/name|reference( 1| 2)?$/.test(t)) return `ref${n}_name` as FieldKey;
    return null;
  }
  // names
  if (/first name|given name|\bfname\b|^first$/.test(t)) return "first_name";
  if (/middle (name|initial)|\bmi\b|\bmname\b/.test(t)) return "middle_name";
  if (/last name|surname|family name|\blname\b|^last$/.test(t)) return "last_name";
  if (/suffix|professional designation|credentials?\b|\bdegree\b|title \(md/.test(t)) return "suffix";
  if (/(practice|group|organi[sz]ation|business|clinic|facility|entity|office|location) name|\bdba\b|doing business/.test(t)) return "practice_name";
  if (/(full|legal|provider|practitioner|physician|applicant) name|^name$/.test(t)) {
    if (/(practice|group|organi[sz]ation|clinic|facility)/.test(ctx) && /^name$/.test(t)) return "practice_name";
    return "full_name";
  }
  if (/specialt/.test(t)) return "specialty";
  // contact details
  if (/e ?mail/.test(t)) return "email";
  if (/\bfax\b/.test(t)) return /(practice|office|location|service|clinic)/.test(ctx || t) ? "practice_fax" : "fax";
  if (/phone|telephone|\btel\b|mobile|\bcell\b/.test(t)) return /(practice|office|location|service|clinic)/.test(ctx || t) ? "practice_phone" : "phone";
  // addresses
  if (/address (line )?2|suite|\bapt\b|unit number|county|country/.test(t)) return null;
  if (/\bcity\b|\btown\b/.test(t)) return `${fam}_city` as FieldKey;
  if (/\bstate\b|province/.test(t)) return `${fam}_state` as FieldKey;
  if (/\bzip\b|postal/.test(t)) return `${fam}_zip` as FieldKey;
  if (/street|address (line )?1\b|address1|^address$|street address|(mailing|billing|practice|physical|service|office) address$/.test(t)) return `${fam}_street` as FieldKey;
  return null;
}

/** HTML autocomplete tokens are written by the portal itself, so they are the strongest hint after a saved mapping. */
export function fromAutocomplete(ac: string): FieldKey | null {
  const tokens = ac.toLowerCase().split(/\s+/).filter(Boolean);
  const last = tokens[tokens.length - 1] || "";
  const fam: Family = tokens.includes("billing") ? "billing" : tokens.includes("shipping") ? "mailing" : "practice";
  const map: Record<string, FieldKey | string> = {
    "given-name": "first_name", "additional-name": "middle_name", "family-name": "last_name", "honorific-suffix": "suffix",
    name: "full_name", email: "email", tel: "phone", "tel-national": "phone", organization: "practice_name",
    "address-line1": `${fam}_street`, "street-address": `${fam}_street`, "address-level2": `${fam}_city`,
    "address-level1": `${fam}_state`, "postal-code": `${fam}_zip`,
  };
  return (map[last] as FieldKey) || null;
}
