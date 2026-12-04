"""Payer list, enrollment stages and payer playbooks.

Playbooks marked verified=False are starting templates: your specialists should
review them once before go-live, because rules differ by state and plan.
"""

# The index of each payer is stored on every enrollment: only ever APPEND to this list, never reorder.
PAYERS = ["Medicare Individual", "Medicaid (provider's state)", "UnitedHealthcare", "Aetna", "Cigna (Evernorth)", "BCBS (state Blue plan)", "Humana (ChoiceCare)",
          "Molina", "Ambetter", "TRICARE",
          # 10+ added for the DC / Maryland market
          "Medicare Group (reassignment)", "Railroad Medicare Individual", "Railroad Medicare Group",
          "MD Medicaid Individual", "MD Medicaid Group", "DC Medicaid Individual", "DC Medicaid Group",
          "Aetna Better Health of MD", "Priority Partners (Johns Hopkins)", "CareFirst BCBS", "Wellpoint MD (Amerigroup)",
          "MedStar Family Choice", "Maryland Physicians Care", "MultiPlan (Claritev)", "VA Community Care Network",
          # 25+ added for the Virginia market and behavioral health
          "HealthSpring (Cigna Medicare)", "Optum Behavioral Health (Provider Express)", "Aetna Better Health of Virginia",
          "Anthem HealthKeepers Plus (VA Medicaid)", "UnitedHealthcare Community Plan", "Anthem BCBS Virginia (commercial)",
          "Carelon Behavioral Health", "Humana Healthy Horizons in Virginia", "Sentara Health Plans (Optima Health)",
          "AmeriHealth Caritas DC"]

# Which payers to suggest (pre-tick) for a provider. all: every state; states: only these states; not_in: every state except these;
# group: only when the provider bills under a group. Each provider can still add or remove any payer.
PAYER_INFO = [
    {"all": True}, {"all": True, "not_in": ["MD", "DC"]}, {"all": True}, {"all": True}, {"all": True},
    {"all": True, "not_in": ["MD", "DC", "VA"]}, {"all": True}, {}, {}, {"all": True},
    {"all": True, "group": True}, {"states": ["MD", "DC", "VA"]}, {"states": ["MD", "DC", "VA"], "group": True},
    {"states": ["MD"]}, {"states": ["MD"], "group": True}, {"states": ["DC"]}, {"states": ["DC"], "group": True},
    {"states": ["MD"]}, {"states": ["MD"]}, {"states": ["MD", "DC", "VA"]}, {"states": ["MD"]},
    {"states": ["MD", "DC"]}, {"states": ["MD"]}, {"states": ["MD", "DC", "VA"]}, {"states": ["MD", "DC", "VA"]},
    # 25+ (Virginia market and behavioral health). {} = never pre-ticked: add per provider.
    {}, {}, {"states": ["VA"]}, {"states": ["VA"]}, {"states": ["VA", "MD", "DC"]}, {"states": ["VA"]},
    {}, {"states": ["VA"]}, {"states": ["VA"]}, {"states": ["DC"]},
]


def suggested_payers(state: str, has_group: bool) -> list[int]:
    out = []
    for j, i in enumerate(PAYER_INFO):
        if i.get("group") and not has_group:
            continue
        if (i.get("all") and state not in i.get("not_in", [])) or state in i.get("states", []):
            out.append(j)
    return out

# Only append: the index is stored on each enrollment.
# Stages are stored as list positions, so new ones go at the end. STAGE_ORDER is the order people work through them.
STAGES = ["Not started", "Data ready", "Needs signature", "Submitted", "Follow-up due", "Approved", "Panel closed",
          "Signed, ready to submit", "Rejected"]
PANEL_CLOSED = 6
SIGNED = 7
REJECTED = 8
STAGE_ORDER = [0, 1, 2, 7, 3, 4, 5, 6, 8]
BEFORE_SUBMIT = (0, 1, 2, 7)
WAITING_ON_PAYER = (3, 4)
# What the payer said after submission (recorded with each status check)
PAYER_STATUS = {"": "No answer yet", "received": "Received by payer", "in_review": "In review", "info_requested": "Payer asked for more information"}

DOC_TYPES = ["CV", "State medical license", "DEA certificate", "State CDS registration", "Board certification", "Training certificate",
             "Malpractice COI", "Malpractice claims history", "Hospital privileges letter", "CAQH attestation", "Diploma", "W-9", "Other"]

# States that require their own controlled dangerous substance (CDS / CSR) registration in addition to DEA.
# Confirm with the state board before relying on this list; rules change.
CDS_STATES = {
    "AL", "CT", "DC", "DE", "HI", "IA", "ID", "IL", "IN", "LA", "MA", "MD", "MI", "MO", "NJ", "NM", "NV", "OK", "RI", "SC", "SD", "UT", "WY",
}

# Standard disclosure (attestation) questions, as asked by CAQH and most payers.
DISCLOSURES = [
    ("malpractice", "Any malpractice claims, suits or settlements in the last 10 years?"),
    ("license_action", "Has any professional license ever been denied, revoked, suspended, restricted or placed on probation?"),
    ("dea_action", "Has any DEA or state CDS registration ever been denied, revoked, suspended or restricted?"),
    ("privileges_action", "Have hospital privileges ever been denied, revoked, suspended, restricted or voluntarily given up under investigation?"),
    ("board_action", "Has any board certification ever been revoked, suspended or not renewed because of an investigation?"),
    ("sanctions", "Ever excluded, sanctioned or debarred by Medicare, Medicaid or any federal program (OIG / SAM)?"),
    ("criminal", "Ever convicted of, or pleaded guilty or no contest to, a felony or a crime related to health care?"),
    ("health", "Any current condition that impairs the ability to practice safely, with or without accommodation?"),
    ("substance", "Currently using illegal drugs or misusing alcohol or prescription drugs?"),
]

# Who does each of the 5 playbook steps.
STEP_OWNERS = ["AI", "Provider", "Specialist", "AI", "Specialist"]

MEDICAID_STATES = {
    "MD": ["Maryland Medicaid", "MPRIME (mprime.health.maryland.gov): replaced ePREP on October 13, 2026"],
    "DC": ["DC Medicaid (DHCF)", "Provider Data Management System: dcpdms.com (enrollment, run by Maximus); medicaid.dc.gov for billing"],
    "TX": ["Texas Medicaid", "TMHP: Provider Enrollment and Management System (PEMS)"],
    "CA": ["Medi-Cal", "PAVE portal"],
    "FL": ["Florida Medicaid", "AHCA Medicaid provider enrollment portal"],
    "NY": ["New York Medicaid", "eMedNY enrollment"],
    "IL": ["Illinois Medicaid", "IMPACT portal"],
    "MA": ["MassHealth", "MassHealth Provider Online Service Center (POSC)"],
    "VA": ["Virginia Medicaid (DMAS)", "PRSS: Medicaid Enterprise System provider portal (Gainwell)"],
    "NJ": ["NJ FamilyCare (NJ Medicaid)", "NJ Medicaid provider enrollment: NJMMIS (njmmis.com, Gainwell Technologies)"],
}

# Years between re-credentialing / revalidation after approval (Medicare revalidates every 5 years;
# commercial payers commonly every 3). Confirm per payer contract.
RECRED_YEARS = [5, 5, 3, 3, 3, 3, 3, 3, 3, 3,  5, 5, 5, 5, 5, 5, 5, 3, 3, 3, 3, 3, 3, 3, 3,  3, 3, 3, 3, 3, 3, 3, 3, 3, 3]

# State-specific notes shown on the enrollment page and in the checklist. Sources: payer/state sites and
# industry guides: confirm with the payer before relying on them. Keys: payer index, or "cds".
STATE_NOTES = {
    "MD": {
        0: "Maryland Medicare is processed by Novitas Solutions (Jurisdiction L). Enroll in PECOS with the CMS-855I.",
        10: "Maryland Medicare is processed by Novitas Solutions (Jurisdiction L). The CMS-855R was discontinued: reassignments are now reported on the CMS-855I (Reassignment topic in PECOS).",
        13: "Maryland Medicaid moved from ePREP to MPRIME on October 13, 2026. Everyone needs a new MPRIME user account; enrollment data on file moved over. "
            "Questions: mdh.mprimegolive@maryland.gov. Maryland HealthChoice MCOs (Priority Partners, MedStar, Wellpoint, Aetna Better Health, MPC) need the Maryland Medicaid number first.",
        14: "Rendering provider linked to the group: the group adds the provider to its Maryland Medicaid account (in ePREP this was the group 'Rendering' application, and the provider accepted the affiliation invitation). "
            "Both the group NPI and the rendering NPI on a claim must be enrolled. MPRIME replaced ePREP on October 13, 2026: check the affiliation steps in MPRIME.",
        "cds": "Maryland CDS registration (Office of Controlled Substances Administration): apply online at egov.maryland.gov/mdh/cds; 3-year registration. "
               "Get it BEFORE the DEA registration for Maryland. Requires 2 hours of CE on prescribing controlled substances and PDMP registration. OCSA: 410-764-2890.",
    },
    "DC": {
        0: "DC Medicare is processed by Novitas Solutions (Jurisdiction L). Enroll in PECOS with the CMS-855I.",
        10: "DC Medicare is processed by Novitas Solutions (Jurisdiction L). Reassignments are reported on the CMS-855I (the CMS-855R was discontinued).",
        15: "DC Medicaid enrollment is done in the Provider Data Management System (dcpdms.com, run by Maximus, who checks the application before DHCF). "
            "Billing and claims are on medicaid.dc.gov (the old dc-medicaid.com site was retired).",
        16: "Group: the group enrolls in DC Medicaid (PDMS) and adds members on its affiliation screen once both the group and the individual are approved. "
            "Group/institution applications have paid an application fee (listed as $595 in a DHCF guide: check the current amount).",
        "cds": "DC Controlled Substance Registration (DC Health, Pharmaceutical Control Division): needs the DC license number; one registration per place of practice; "
               "fee listed as $130 for two years (check the current amount). Get it before the DEA registration for DC.",
    },
    "MA": {
        0: "Massachusetts Medicare is processed by NGS (Jurisdiction K).",
        1: "MassHealth: enroll on the Provider Online Service Center (POSC) and send the Provider Enrollment Data Collection Form to set up the "
           "POSC Primary User. Required whether the provider works alone or in a group. MassHealth customer service: 800-841-2900.",
        5: "Blue Cross Blue Shield of Massachusetts: complete BOTH the contracting application and credentialing (BCBSMA credentials every "
           "provider except hospital-based physicians). Application status: Providerapplicationstatus@bcbsma.com. Harvard Pilgrim and Tufts "
           "(Point32Health) credential only after a signed agreement. Many MA plans and hospitals accept the uniform Integrated "
           "Massachusetts Application (IMA). Commercial plans typically take 90 to 120 days, up to 180. Some MA plans re-credential every 2 years.",
        "cds": "MA Controlled Substances Registration (MCSR): apply online after the MA license is active; about 5 to 10 business days. "
               "Each practice location needs its own registration. Needed together with DEA for Schedules II to V.",
    },
    "VA": {
        0: "Virginia Medicare is processed by Palmetto GBA (Jurisdiction M).",
        1: "Virginia Medicaid: enroll in PRSS (Medicaid Enterprise System, run by Gainwell): New Enrollment. Fee-for-service and managed care "
           "network providers must enroll and revalidate at least every 5 years. PRSS help: 888-829-5373.",
        5: "Anthem (Virginia): commercial and Medicare Advantage enrollment is submitted in Availity Essentials → Payer Spaces → Provider "
           "Enrollment and Network Management. Credentialing typically takes about 45 days after a complete CAQH application; authorize "
           "Anthem in CAQH. Questions: credentialing@anthem.com. HealthKeepers Plus (Medicaid) needs the PRSS enrollment first.",
    },
    "NJ": {
        0: "New Jersey Medicare is processed by Novitas Solutions (Jurisdiction L). Reported timelines in NJ: 90 to 180 days, the longest of the main payers. Set up the PECOS (I&A) login early.",
        1: "NJ FamilyCare: typically 45 to 75 days. Call NJ Medicaid before starting to confirm the forms for this provider type. "
           "After the Medicaid ID, each NJ FamilyCare managed care plan credentials separately (most use CAQH): Horizon NJ Health, "
           "Aetna Better Health of NJ, Wellpoint (formerly Amerigroup) NJ: separate contract, UnitedHealthcare Community Plan NJ, and Fidelis Care NJ. Confirm the current plan list.",
        2: "NJ: typically 60 to 90 days. CAQH must be current and UHC authorized.",
        3: "NJ: Aetna participation request, then credentialing after the signed contract.",
        4: "NJ: typically 60 to 90 days. CAQH must be current and Cigna authorized.",
        5: "Horizon Blue Cross Blue Shield of New Jersey: typically 60 to 100 days and the most paperwork of the NJ payers. Besides CAQH, expect several signed "
           "agreements, a formal letter of intent and, for nurse practitioners, sometimes a collaboration statement. Gather these before submitting.",
        "cds": "NJ CDS registration (NJ Division of Consumer Affairs): $40 fee; about 2 to 3 weeks when applied by email, 4 to 6 weeks by mail. "
               "Get it before the DEA registration for NJ: DEA requires the state registration first.",
    },
}

AI_MODELS = {
    "sonnet": {"id": "claude-sonnet-5-5", "name": "Claude Sonnet 5.5", "in": 2.0, "out": 10.0},
    "haiku": {"id": "claude-haiku-5-5", "name": "Claude Haiku 5.5", "in": 0.10, "out": 0.50},
    "opus": {"id": "claude-opus-5-5", "name": "Claude Opus 5.5", "in": 4.0, "out": 20.0},
}

_SIMPLE_COMMERCIAL_STEPS = ["AI fills plan request", "Provider signs", "Specialist submits", "AI follows up", "Effective date recorded"]

PLAYBOOKS = [
    {"type": "Government", "channel": "PECOS (online)", "portal": "pecos.cms.hhs.gov: processed by your Medicare Administrative Contractor (MAC)", "verified": True,
     "prereq": ["NPI active in NPPES", "PECOS login (I&A account)", "Group enrolled with CMS-855B if benefits are reassigned to a group"],
     "forms": ["CMS-855I: individual provider", "CMS-855B: group (only if the group is new)", "CMS-588: EFT (only if new)", "Reassignment of benefits to the group"],
     "docs": ["State medical license", "Board certification / training", "Group IRS letter (CP575) if new group", "Voided check or bank letter for EFT"],
     "steps": ["AI fills all 855I answers from the master profile", "Provider e-signs in PECOS", "Specialist submits in PECOS", "AI tracks MAC status and flags any development request", "PTAN and effective date recorded; revalidation date tracked"],
     "timeline": "Roughly 30 to 60+ days; varies by MAC", "followup": "Check every 14 days; answer MAC requests before their deadline", "recred": "Revalidation generally every 5 years (CMS)", "followup_days": 14},
    {"type": "Government", "channel": "State Medicaid portal", "portal": "Different for every state: see state list", "verified": False,
     "prereq": ["NPI", "Many states expect Medicare enrollment details first", "Some provider types: fingerprints or site visit"],
     "forms": ["State online enrollment application", "State disclosure / ownership forms", "EFT and W-9"],
     "docs": ["State medical license", "DEA (if prescribing)", "Board certification", "Malpractice COI", "W-9"],
     "steps": ["AI fills the state application from the master profile", "Provider signs state attestation", "Specialist submits on the state portal", "AI tracks the state portal and flags requests", "Medicaid ID recorded: unlocks Medicaid managed care plans"],
     "timeline": "Varies by state (often 30 to 90 days)", "followup": "Check every 14 days", "recred": "Revalidation per state rules (commonly every 3 to 5 years)", "followup_days": 14},
    {"type": "Commercial", "channel": "Onboard Pro (UHC Provider Portal)", "portal": "UnitedHealthcare Provider Portal → Onboard Pro, sign in with One Healthcare ID", "verified": True,
     "prereq": ["CAQH profile complete and attested", "UHC authorized to view CAQH", "For Community Plan (Medicaid): state Medicaid ID first"],
     "forms": ["Onboard Pro request (pulls data from CAQH)", "Contract (sent after credentialing)"],
     "docs": ["Everything already in CAQH", "W-9", "Malpractice COI"],
     "steps": ["AI checks CAQH is current and UHC is authorized", "Provider re-attests CAQH if due", "Specialist submits request in Onboard Pro", "AI checks Onboard Pro status weekly", "Credentialed → contract signed → effective date recorded"],
     "timeline": "Varies; status visible in Onboard Pro", "followup": "Weekly status check in Onboard Pro", "recred": "Recredentialing about every 3 years", "followup_days": 7},
    {"type": "Commercial", "channel": "Aetna request for participation", "portal": "Aetna Provider Onboarding Center → Join our network; Availity once participating", "verified": True,
     "prereq": ["CAQH profile complete and attested", "Aetna authorized in CAQH"],
     "forms": ["Online request for participation", "Contract (credentialing starts after signed contract)"],
     "docs": ["Everything already in CAQH"],
     "steps": ["AI checks CAQH and fills the participation request", "Provider signs contract when it arrives", "Specialist submits request", "AI follows up with Aetna credentialing", "Effective date recorded"],
     "timeline": "About 60 to 90 days after signed contract (Aetna)", "followup": "Every 21 days", "recred": "Recredentialing about every 3 years", "followup_days": 21},
    {"type": "Commercial", "channel": "Cigna credentialing request", "portal": "Cigna for HCP: credentialing request", "verified": False,
     "prereq": ["CAQH profile complete and attested", "Cigna authorized in CAQH"], "forms": ["Online credentialing request", "Contract"], "docs": ["Everything already in CAQH"],
     "steps": ["AI checks CAQH and fills the request", "Provider signs contract", "Specialist submits request", "AI follows up", "Effective date recorded"],
     "timeline": "Commonly 60 to 90 days", "followup": "Every 21 days", "recred": "About every 3 years", "followup_days": 21},
    {"type": "Commercial", "channel": "State BCBS plan (often via Availity)", "portal": "Depends on the state Blue plan", "verified": False,
     "prereq": ["CAQH complete", "Know which state Blue plan covers the practice"], "forms": ["Plan-specific enrollment request", "Contract"], "docs": ["Everything already in CAQH"],
     "steps": ["AI identifies the state plan and fills its request", "Provider signs", "Specialist submits on the plan portal", "AI follows up", "Effective date recorded"],
     "timeline": "Varies by plan", "followup": "Every 21 days", "recred": "About every 3 years", "followup_days": 21},
    {"type": "Commercial", "channel": "CAQH + Humana contract request", "portal": "Humana provider site → Join our network; status in Availity Essentials", "verified": True,
     "prereq": ["CAQH ProView required: grant Humana access", "For Medicaid plans: state Medicaid ID first"], "forms": ["Humana contract application"], "docs": ["Everything in CAQH"],
     "steps": ["AI checks CAQH and Humana access", "Provider re-attests CAQH if due", "Specialist submits contract request", "AI checks Availity status", "Effective date recorded"],
     "timeline": "Varies by market", "followup": "Every 21 days", "recred": "About every 3 years", "followup_days": 21},
    {"type": "Commercial", "channel": "Molina plan portal (Medicaid / Marketplace)", "portal": "State Molina plan", "verified": False,
     "prereq": ["CAQH complete", "State Medicaid ID for Medicaid lines"], "forms": ["Plan enrollment request", "Contract"], "docs": ["Everything in CAQH"],
     "steps": _SIMPLE_COMMERCIAL_STEPS, "timeline": "Varies by state", "followup": "Every 21 days", "recred": "About every 3 years", "followup_days": 21},
    {"type": "Commercial", "channel": "Ambetter state plan (Marketplace)", "portal": "State Ambetter plan provider site", "verified": False,
     "prereq": ["CAQH complete"], "forms": ["Plan enrollment request", "Contract"], "docs": ["Everything in CAQH"],
     "steps": _SIMPLE_COMMERCIAL_STEPS, "timeline": "Varies by state", "followup": "Every 21 days", "recred": "About every 3 years", "followup_days": 21},
    {"type": "Government", "channel": "Regional TRICARE contractor", "portal": "East region: Humana Military · West region: TriWest", "verified": False,
     "prereq": ["NPI", "Medicare enrollment details usually requested"], "forms": ["Regional contractor application"], "docs": ["License", "Board certification", "Malpractice COI", "W-9"],
     "steps": ["AI fills the regional application", "Provider signs", "Specialist submits on contractor portal", "AI follows up", "Effective date recorded"],
     "timeline": "Varies by region", "followup": "Every 21 days", "recred": "Per contractor", "followup_days": 21},
]

# Playbooks for payers 10+ (DC / Maryland market). Starting templates: confirm with your team.
PLAYBOOKS += [
    {"type": "Government", "channel": "PECOS: reassignment to the group", "portal": "pecos.cms.hhs.gov: processed by the MAC (MD and DC: Novitas, Jurisdiction L)", "verified": True,
     "prereq": ["Provider enrolled in Medicare (CMS-855I) or enrolling at the same time", "Group enrolled in Medicare (CMS-855B)", "Group's PECOS access (I&A) linked"],
     "forms": ["CMS-855I: Reassignment topic (the CMS-855R was discontinued)", "Group's authorized or delegated official signs"],
     "docs": ["Provider's Medicare PTAN / 855I details", "Group PTAN and Tax ID"],
     "steps": ["AI fills the reassignment from the master profile and group", "Provider and group official sign in PECOS", "Specialist submits in PECOS", "AI tracks the MAC status", "Group PTAN for the provider and effective date recorded"],
     "timeline": "Roughly 30 to 60 days; varies by MAC", "followup": "Check every 14 days", "recred": "Revalidates with Medicare (every 5 years)", "followup_days": 14},
    {"type": "Government", "channel": "Railroad Medicare PTAN request", "portal": "Palmetto GBA Railroad Medicare: PTAN Lookup and Request Tool", "verified": True,
     "prereq": ["Active Medicare Part B enrollment and PTAN", "Enrolled under a Tax ID (the tool cannot find PTANs enrolled under an SSN)"],
     "forms": ["No CMS-855 needed: request the Railroad Medicare PTAN online, or by letter on practice letterhead"], "docs": ["Part B PTAN and NPI"],
     "steps": ["AI checks the Part B PTAN and NPI", "No provider signature needed for the online request", "Specialist requests the RR PTAN in the Palmetto tool", "AI follows up (up to 30 days)", "RR PTAN recorded: effective date matches the Part B PTAN"],
     "timeline": "Up to 30 calendar days", "followup": "Check after 14 days", "recred": "Follows Medicare revalidation", "followup_days": 14},
    {"type": "Government", "channel": "Railroad Medicare PTAN request (group)", "portal": "Palmetto GBA Railroad Medicare: PTAN Lookup and Request Tool", "verified": True,
     "prereq": ["Group's Medicare Part B PTAN", "Provider reassigned to the group in Medicare"], "forms": ["RR PTAN request for the group"], "docs": ["Group PTAN, NPI and Tax ID"],
     "steps": ["AI checks the group PTAN", "No provider signature needed", "Specialist requests the group RR PTAN", "AI follows up", "RR PTAN recorded"],
     "timeline": "Up to 30 calendar days", "followup": "Check after 14 days", "recred": "Follows Medicare revalidation", "followup_days": 14},
    {"type": "Government", "channel": "Maryland Medicaid: MPRIME", "portal": "mprime.health.maryland.gov (replaced ePREP on Oct 13, 2026)", "verified": False,
     "prereq": ["NPI", "Maryland license", "MPRIME user account"], "forms": ["MPRIME individual enrollment application"],
     "docs": ["License", "DEA and Maryland CDS (if prescribing)", "Board certification", "Malpractice COI"],
     "steps": ["AI fills the MPRIME application", "Provider signs", "Specialist submits in MPRIME", "AI follows up", "Maryland Medicaid number recorded"],
     "timeline": "Varies", "followup": "Every 14 days", "recred": "Revalidation at least every 5 years", "followup_days": 14},
    {"type": "Government", "channel": "Maryland Medicaid: group rendering affiliation", "portal": "mprime.health.maryland.gov", "verified": False,
     "prereq": ["Group enrolled in Maryland Medicaid", "Provider's NPI (enrolled or enrolling)"], "forms": ["Group adds the rendering provider; provider accepts the affiliation"],
     "docs": ["Provider NPI"], "steps": _SIMPLE_COMMERCIAL_STEPS,
     "timeline": "Varies", "followup": "Every 14 days", "recred": "With the Medicaid revalidation", "followup_days": 14},
    {"type": "Government", "channel": "DC Medicaid: PDMS", "portal": "dcpdms.com (enrollment, Maximus) · medicaid.dc.gov (billing)", "verified": False,
     "prereq": ["NPI", "DC license", "PDMS account"], "forms": ["PDMS individual enrollment application", "Provider agreement"],
     "docs": ["DC license", "DEA and DC CSR (if prescribing)", "Board certification", "Malpractice COI", "W-9"],
     "steps": ["AI fills the PDMS application", "Provider signs the agreement", "Specialist submits in PDMS", "AI follows up (Maximus reviews, then DHCF)", "DC Medicaid ID recorded"],
     "timeline": "Varies", "followup": "Every 14 days", "recred": "Revalidation at least every 5 years", "followup_days": 14},
    {"type": "Government", "channel": "DC Medicaid: group affiliation", "portal": "dcpdms.com: group's affiliation screen", "verified": False,
     "prereq": ["Group and provider both approved in DC Medicaid"], "forms": ["Affiliation added from the group's registration"], "docs": ["Provider DC Medicaid ID"],
     "steps": _SIMPLE_COMMERCIAL_STEPS, "timeline": "Varies", "followup": "Every 14 days", "recred": "With the Medicaid revalidation", "followup_days": 14},
    {"type": "Commercial", "channel": "Aetna Better Health of Maryland (Medicaid MCO)", "portal": "aetnabetterhealth.com/maryland/providers: Join our network", "verified": False,
     "prereq": ["Maryland Medicaid number", "CAQH complete and attested"], "forms": ["Join request", "Contract (contracting and credentialing are separate)"], "docs": ["Everything in CAQH"],
     "steps": _SIMPLE_COMMERCIAL_STEPS, "timeline": "Varies", "followup": "Every 21 days", "recred": "About every 3 years", "followup_days": 21},
    {"type": "Commercial", "channel": "Priority Partners: Letter of Interest", "portal": "Johns Hopkins Health Plans → Providers → Letter of Interest form", "verified": False,
     "prereq": ["Maryland Medicaid number", "CAQH (Maryland Uniform Credentialing Form)"], "forms": ["Online Letter of Interest", "MUCF via CAQH", "Contract"], "docs": ["Everything in CAQH"],
     "steps": _SIMPLE_COMMERCIAL_STEPS, "timeline": "Credentialing up to 120 days (claims paid at the group rate meanwhile when added to a participating group)", "followup": "Every 21 days", "recred": "About every 3 years", "followup_days": 21},
    {"type": "Commercial", "channel": "CareFirst: CAQH credentialing", "portal": "carefirst.com/professionalcredentialing", "verified": False,
     "prereq": ["CAQH complete, attested and CareFirst authorized"], "forms": ["CAQH ProView application", "CareFirst participation agreement"], "docs": ["Everything in CAQH"],
     "steps": _SIMPLE_COMMERCIAL_STEPS, "timeline": "Varies", "followup": "Every 21 days", "recred": "About every 3 years", "followup_days": 21},
    {"type": "Commercial", "channel": "Wellpoint Maryland: join / Availity", "portal": "wellpoint.com/md/provider: Join our network; enrollment in Availity", "verified": False,
     "prereq": ["Maryland Medicaid number (Medicaid plan)", "CAQH complete and Wellpoint authorized"], "forms": ["Availity provider enrollment request", "Contract"], "docs": ["Everything in CAQH"],
     "steps": _SIMPLE_COMMERCIAL_STEPS, "timeline": "About 45 days after a complete CAQH application (other states' figure)", "followup": "Every 21 days", "recred": "Every 3 years", "followup_days": 21},
    {"type": "Commercial", "channel": "MedStar Family Choice: interest form", "portal": "MD: medstarfamilychoice.com · DC: medstarfamilychoicedc.com: Become a provider", "verified": False,
     "prereq": ["MD: Maryland Medicaid number (required since 2019)", "DC: authorize MedStar Family Choice DC in CAQH", "Specialists: privileges at a participating hospital"],
     "forms": ["New Provider/Group Interest Form", "CAQH data form", "Contract"], "docs": ["Everything in CAQH"],
     "steps": _SIMPLE_COMMERCIAL_STEPS, "timeline": "DC: within 120 days of the plan's notice of intent", "followup": "Every 21 days", "recred": "About every 3 years", "followup_days": 21},
    {"type": "Commercial", "channel": "Maryland Physicians Care: letter of intent", "portal": "marylandphysicianscare.com/become-a-provider", "verified": False,
     "prereq": ["Maryland Medicaid number", "CAQH complete"], "forms": ["Non-binding letter of intent to the Contracting Department", "Contract"], "docs": ["Everything in CAQH"],
     "steps": _SIMPLE_COMMERCIAL_STEPS, "timeline": "Varies; PCPs and OB/GYNs have a site audit first", "followup": "Every 21 days", "recred": "About every 3 years", "followup_days": 21},
    {"type": "Commercial", "channel": "MultiPlan (Claritev): join our network", "portal": "claritev.com/support/providers", "verified": False,
     "prereq": ["CAQH or state credentialing form"], "forms": ["Credentialing application", "Signed Claritev/MultiPlan provider contract (required with the application)"], "docs": ["Everything in CAQH"],
     "steps": _SIMPLE_COMMERCIAL_STEPS, "timeline": "Varies", "followup": "Every 21 days", "recred": "About every 3 years", "followup_days": 21},
    {"type": "Government", "channel": "VA CCN: regional administrator", "portal": "Region 1 (MD, DC, VA): Optum: vacommunitycare.com, 888-901-7407", "verified": False,
     "prereq": ["Not automatic: sign up with the regional administrator", "Active license, NPI, no exclusions"], "forms": ["Optum CCN provider application", "Agreement"], "docs": ["License", "Malpractice COI", "W-9"],
     "steps": _SIMPLE_COMMERCIAL_STEPS, "timeline": "Varies", "followup": "Every 21 days", "recred": "Per Optum", "followup_days": 21},
]
# Playbooks for payers 25+ (Virginia market and behavioral health). Starting templates, not verified:
# confirm each with the plan's provider relations team before relying on it, then mark it verified in Payer playbooks.
_VA_MEDICAID_PREREQ = "Virginia Medicaid (DMAS) enrollment first: the plan needs the provider's Medicaid ID"
PLAYBOOKS += [
    {"type": "Commercial", "channel": "HealthSpring (Medicare Advantage): join the network", "portal": "HealthSpring provider website: Join our network", "verified": False,
     "prereq": ["Active Medicare enrollment (PTAN)", "CAQH complete, attested and HealthSpring authorized"], "forms": ["Network participation request", "Contract"],
     "docs": ["Everything in CAQH"], "steps": _SIMPLE_COMMERCIAL_STEPS, "timeline": "Varies by market", "followup": "Every 21 days", "recred": "About every 3 years", "followup_days": 21},
    {"type": "Commercial", "channel": "Optum Behavioral Health: Provider Express", "portal": "providerexpress.com: Join our network", "verified": False,
     "prereq": ["Behavioral health providers", "CAQH complete, attested and Optum authorized"], "forms": ["Network participation request on Provider Express", "Contract"],
     "docs": ["Everything in CAQH"], "steps": _SIMPLE_COMMERCIAL_STEPS, "timeline": "Varies; the network may be closed for some areas or specialties", "followup": "Every 21 days", "recred": "About every 3 years", "followup_days": 21},
    {"type": "Commercial", "channel": "Aetna Better Health of Virginia (Medicaid MCO)", "portal": "aetnabetterhealth.com/virginia: Providers, Join our network", "verified": False,
     "prereq": [_VA_MEDICAID_PREREQ, "CAQH complete and attested"], "forms": ["Join request", "Contract"], "docs": ["Everything in CAQH"],
     "steps": _SIMPLE_COMMERCIAL_STEPS, "timeline": "Varies", "followup": "Every 21 days", "recred": "About every 3 years", "followup_days": 21},
    {"type": "Commercial", "channel": "Anthem HealthKeepers Plus (Medicaid MCO)", "portal": "Anthem provider site: Join our network; requests in Availity Essentials", "verified": False,
     "prereq": [_VA_MEDICAID_PREREQ, "CAQH complete and Anthem authorized", "Availity Essentials account for the practice"], "forms": ["Provider enrollment request in Availity", "Contract"],
     "docs": ["Everything in CAQH"], "steps": _SIMPLE_COMMERCIAL_STEPS, "timeline": "Varies", "followup": "Every 21 days", "recred": "About every 3 years", "followup_days": 21},
    {"type": "Commercial", "channel": "UnitedHealthcare Community Plan (Medicaid): Onboard Pro", "portal": "UnitedHealthcare Provider Portal → Onboard Pro (One Healthcare ID)", "verified": False,
     "prereq": ["State Medicaid ID first (VA, MD or DC)", "CAQH complete, attested and UHC authorized"], "forms": ["Onboard Pro request for the Community Plan", "Contract"],
     "docs": ["Everything in CAQH"], "steps": _SIMPLE_COMMERCIAL_STEPS, "timeline": "Varies; status visible in Onboard Pro", "followup": "Every 14 days", "recred": "About every 3 years", "followup_days": 14},
    {"type": "Commercial", "channel": "Anthem BCBS Virginia: Availity enrollment", "portal": "Availity Essentials → Payer Spaces → Anthem → Provider enrollment", "verified": False,
     "prereq": ["CAQH complete and Anthem authorized", "Availity Essentials account for the practice"], "forms": ["Provider enrollment request in Availity", "Contract (for a new group)"],
     "docs": ["Everything in CAQH", "W-9"], "steps": _SIMPLE_COMMERCIAL_STEPS, "timeline": "Varies", "followup": "Every 21 days", "recred": "About every 3 years", "followup_days": 21},
    {"type": "Commercial", "channel": "Carelon Behavioral Health: join the network", "portal": "Carelon Behavioral Health provider site: Join our network", "verified": False,
     "prereq": ["Behavioral health providers", "CAQH complete, attested and Carelon authorized", "Which health plans Carelon manages in the state"],
     "forms": ["Network participation request", "Contract"], "docs": ["Everything in CAQH"],
     "steps": _SIMPLE_COMMERCIAL_STEPS, "timeline": "Varies by plan and area", "followup": "Every 21 days", "recred": "About every 3 years", "followup_days": 21},
    {"type": "Commercial", "channel": "Humana Healthy Horizons in Virginia (Medicaid MCO)", "portal": "Humana provider site → Join our network; status in Availity Essentials", "verified": False,
     "prereq": [_VA_MEDICAID_PREREQ, "CAQH complete and Humana authorized"], "forms": ["Contract request", "Contract"], "docs": ["Everything in CAQH"],
     "steps": _SIMPLE_COMMERCIAL_STEPS, "timeline": "Varies", "followup": "Every 21 days", "recred": "About every 3 years", "followup_days": 21},
    {"type": "Commercial", "channel": "Sentara Health Plans: join the network", "portal": "sentarahealthplans.com → Providers → Join our network (formerly Optima Health)", "verified": False,
     "prereq": ["CAQH complete, attested and Sentara authorized", "For the Medicaid plan: Virginia Medicaid ID first"], "forms": ["Participation request", "Contract"],
     "docs": ["Everything in CAQH"], "steps": _SIMPLE_COMMERCIAL_STEPS, "timeline": "Varies", "followup": "Every 21 days", "recred": "About every 3 years", "followup_days": 21},
    {"type": "Commercial", "channel": "AmeriHealth Caritas DC (Medicaid MCO)", "portal": "AmeriHealth Caritas DC provider site: Join our network", "verified": False,
     "prereq": ["DC Medicaid ID first", "CAQH complete and AmeriHealth Caritas DC authorized"], "forms": ["Participation request", "Contract"], "docs": ["Everything in CAQH"],
     "steps": _SIMPLE_COMMERCIAL_STEPS, "timeline": "Varies", "followup": "Every 21 days", "recred": "About every 3 years", "followup_days": 21},
]
assert len(PLAYBOOKS) == len(PAYERS) == len(RECRED_YEARS) == len(PAYER_INFO)

# An application with no payer decision after this many days gets a follow-up draft.
FOLLOWUP_AFTER_DAYS = 30
