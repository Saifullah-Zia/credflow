// Generated from backend/app/ext_fields.py CATALOG. Keep both in step (backend test test_catalog_in_sync checks it).
export type FieldKey =
  | "full_name"
  | "first_name"
  | "middle_name"
  | "last_name"
  | "suffix"
  | "npi"
  | "group_npi"
  | "tin"
  | "taxonomy"
  | "specialty"
  | "caqh_id"
  | "medicare_ptan"
  | "medicaid_id"
  | "email"
  | "phone"
  | "fax"
  | "practice_name"
  | "practice_street"
  | "practice_city"
  | "practice_state"
  | "practice_zip"
  | "practice_phone"
  | "practice_fax"
  | "mailing_street"
  | "mailing_city"
  | "mailing_state"
  | "mailing_zip"
  | "billing_street"
  | "billing_city"
  | "billing_state"
  | "billing_zip"
  | "license_number"
  | "license_state"
  | "license_issued"
  | "license_expiry"
  | "dea_number"
  | "dea_expiry"
  | "cds_number"
  | "cds_expiry"
  | "board_name"
  | "board_specialty"
  | "board_number"
  | "board_expiry"
  | "school_name"
  | "school_degree"
  | "school_grad"
  | "residency_name"
  | "residency_program"
  | "residency_start"
  | "residency_end"
  | "fellowship_name"
  | "fellowship_program"
  | "fellowship_start"
  | "fellowship_end"
  | "malpractice_carrier"
  | "malpractice_policy"
  | "malpractice_expiry"
  | "malpractice_limits"
  | "contact_name"
  | "contact_phone"
  | "contact_email"
  | "ref1_name"
  | "ref1_phone"
  | "ref1_email"
  | "ref2_name"
  | "ref2_phone"
  | "ref2_email";

export const CATALOG: Record<FieldKey, { label: string; group: string; restricted?: boolean }> = {
  full_name: { label: "Full legal name", group: "Identity" },
  first_name: { label: "First name", group: "Identity" },
  middle_name: { label: "Middle name", group: "Identity" },
  last_name: { label: "Last name", group: "Identity" },
  suffix: { label: "Professional suffix", group: "Identity" },
  npi: { label: "Individual NPI (Type 1)", group: "Identifiers" },
  group_npi: { label: "Group NPI (Type 2)", group: "Identifiers" },
  tin: { label: "Tax ID (TIN)", group: "Identifiers", restricted: true },
  taxonomy: { label: "Taxonomy code", group: "Identifiers" },
  specialty: { label: "Specialty", group: "Identifiers" },
  caqh_id: { label: "CAQH ProView ID", group: "Identifiers" },
  medicare_ptan: { label: "Medicare PTAN", group: "Identifiers" },
  medicaid_id: { label: "Medicaid provider ID", group: "Identifiers" },
  email: { label: "Email", group: "Contact" },
  phone: { label: "Phone", group: "Contact" },
  fax: { label: "Fax", group: "Contact" },
  practice_name: { label: "Practice or group name", group: "Practice address" },
  practice_street: { label: "Practice street", group: "Practice address" },
  practice_city: { label: "Practice city", group: "Practice address" },
  practice_state: { label: "Practice state", group: "Practice address" },
  practice_zip: { label: "Practice ZIP", group: "Practice address" },
  practice_phone: { label: "Practice phone", group: "Practice address" },
  practice_fax: { label: "Practice fax", group: "Practice address" },
  mailing_street: { label: "Mailing street", group: "Mailing address" },
  mailing_city: { label: "Mailing city", group: "Mailing address" },
  mailing_state: { label: "Mailing state", group: "Mailing address" },
  mailing_zip: { label: "Mailing ZIP", group: "Mailing address" },
  billing_street: { label: "Billing street", group: "Billing address" },
  billing_city: { label: "Billing city", group: "Billing address" },
  billing_state: { label: "Billing state", group: "Billing address" },
  billing_zip: { label: "Billing ZIP", group: "Billing address" },
  license_number: { label: "State license number", group: "Licenses" },
  license_state: { label: "License state", group: "Licenses" },
  license_issued: { label: "License issue date", group: "Licenses" },
  license_expiry: { label: "License expiration", group: "Licenses" },
  dea_number: { label: "DEA number", group: "Licenses" },
  dea_expiry: { label: "DEA expiration", group: "Licenses" },
  cds_number: { label: "State CDS number", group: "Licenses" },
  cds_expiry: { label: "CDS expiration", group: "Licenses" },
  board_name: { label: "Certifying board", group: "Board certification" },
  board_specialty: { label: "Board specialty", group: "Board certification" },
  board_number: { label: "Board certificate number", group: "Board certification" },
  board_expiry: { label: "Board certification expiration", group: "Board certification" },
  school_name: { label: "Medical school", group: "Education" },
  school_degree: { label: "Degree", group: "Education" },
  school_grad: { label: "Graduation date", group: "Education" },
  residency_name: { label: "Residency hospital", group: "Education" },
  residency_program: { label: "Residency program", group: "Education" },
  residency_start: { label: "Residency start", group: "Education" },
  residency_end: { label: "Residency end", group: "Education" },
  fellowship_name: { label: "Fellowship hospital", group: "Education" },
  fellowship_program: { label: "Fellowship program", group: "Education" },
  fellowship_start: { label: "Fellowship start", group: "Education" },
  fellowship_end: { label: "Fellowship end", group: "Education" },
  malpractice_carrier: { label: "Malpractice carrier", group: "Malpractice" },
  malpractice_policy: { label: "Malpractice policy number", group: "Malpractice" },
  malpractice_expiry: { label: "Malpractice expiration", group: "Malpractice" },
  malpractice_limits: { label: "Coverage limits", group: "Malpractice" },
  contact_name: { label: "Credentialing contact name", group: "Contacts" },
  contact_phone: { label: "Credentialing contact phone", group: "Contacts" },
  contact_email: { label: "Credentialing contact email", group: "Contacts" },
  ref1_name: { label: "Reference 1 name", group: "References" },
  ref1_phone: { label: "Reference 1 phone", group: "References" },
  ref1_email: { label: "Reference 1 email", group: "References" },
  ref2_name: { label: "Reference 2 name", group: "References" },
  ref2_phone: { label: "Reference 2 phone", group: "References" },
  ref2_email: { label: "Reference 2 email", group: "References" },
};

export const FIELD_KEYS = Object.keys(CATALOG) as FieldKey[];
