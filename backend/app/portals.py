"""Where to apply: official enrollment pages, portals and what each payer asks for.

Researched December 2026 from the payers' and states' own sites. Payers move pages often: if a link
breaks, search the payer's provider site for "join our network". Each entry is (label, url).
"""

CAQH = ("CAQH ProView", "https://proview.caqh.org/")
NPPES = ("NPPES (update NPI record)", "https://nppes.cms.hhs.gov/")
AVAILITY = ("Availity Essentials", "https://www.availity.com/")
DEA = ("DEA Diversion: registration", "https://www.deadiversion.usdoj.gov/")
OIG = ("OIG exclusion list (LEIE)", "https://exclusions.oig.hhs.gov/")
SAM = ("SAM.gov exclusions", "https://sam.gov/")

RR_TOOL = ("Railroad Medicare PTAN Lookup and Request Tool", "https://www4.palmettogba.com/ecx_rrPtanStatusv2/")
RR_INFO = ("Palmetto GBA: enroll in Railroad Medicare", "https://dominoapps.palmettogba.com/palmetto/rr.nsf/DID/DWVK5LIARC")
MD_MEDICAID = [("Maryland Medicaid: MPRIME enrollment portal", "https://mprime.health.maryland.gov/"),
               ("Maryland Medicaid: MPRIME help and FAQs", "https://health.maryland.gov/mmcp/provider/Pages/mprime.aspx")]
DC_MEDICAID = [("DC Medicaid: Provider Data Management System (enroll)", "https://www.dcpdms.com/"),
               ("DC Medicaid provider portal (billing)", "https://medicaid.dc.gov/")]

# Index matches payers.PAYERS
PAYER_LINKS: dict[int, list[tuple[str, str]]] = {
    0: [("PECOS: apply online (CMS-855I)", "https://pecos.cms.hhs.gov/"),
        ("CMS: become a Medicare provider", "https://www.cms.gov/medicare/enrollment-renewal/providers-suppliers"), NPPES],
    1: [],  # state-specific, see STATE_LINKS
    2: [("UHC: Join our network", "https://www.uhcprovider.com/en/resource-library/Join-Our-Network.html"),
        ("Onboard Pro (UHC Provider Portal)", "https://www.uhcprovider.com/en/resource-library/provider-portal-resources/onboard-pro.html"), CAQH],
    3: [("Aetna: Join the network", "https://www.aetna.com/health-care-professionals/join-the-aetna-network.html"),
        ("Aetna: how to join (FAQ)", "https://www.aetna.com/faqs-health-insurance/health-care-professionals-join-network.html"), CAQH],
    4: [("Cigna: credentialing", "https://www.cigna.com/health-care-providers/credentialing"), CAQH],
    5: [("Find the state Blue plan", "https://www.bcbs.com/"), CAQH, AVAILITY],
    6: [("Humana: join the network", "https://provider.humana.com/join-humana-network"),
        ("Humana: credentialing and CAQH", "https://provider.humana.com/join-humana-network/credentialing-caqh"), AVAILITY, CAQH],
    7: [("Molina: providers (pick your state)", "https://www.molinahealthcare.com/providers"), CAQH],
    8: [("Ambetter: become a provider", "https://www.ambetterhealth.com/join-ambetter/become-a-provider.html"),
        ("Ambetter: provider resources (pick your state)", "https://www.ambetterhealth.com/en/provider-resources/")],
    9: [("TRICARE: how to become a provider", "https://tricare.mil/FAQs/General/GEN_Become_Provider"),
        ("TRICARE East: Humana Military", "https://www.humanamilitary.com/provider"), ("TRICARE West: TriWest", "https://www.tricare-west.com/")],
    10: [("PECOS: add reassignment (CMS-855I)", "https://pecos.cms.hhs.gov/"),
         ("CMS: become a Medicare provider", "https://www.cms.gov/medicare/enrollment-renewal/providers-suppliers")],
    11: [RR_TOOL, RR_INFO], 12: [RR_TOOL, RR_INFO],
    13: MD_MEDICAID, 14: MD_MEDICAID,
    15: DC_MEDICAID, 16: DC_MEDICAID,
    17: [("Aetna Better Health of Maryland: join our network", "https://www.aetnabetterhealth.com/maryland/providers/join"), CAQH],
    18: [("Johns Hopkins Health Plans (Priority Partners): providers, Letter of Interest", "https://www.hopkinsmedicine.org/johns-hopkins-health-plans/providers-physicians"), CAQH],
    19: [("CareFirst: professional credentialing", "https://www.carefirst.com/professionalcredentialing"), CAQH],
    20: [("Wellpoint Maryland: join our network", "https://www.wellpoint.com/md/provider/state-federal/join-our-network"),
         ("Wellpoint Maryland: credentialing", "https://www.wellpoint.com/md/provider/state-federal/join-our-network/credentialing"), AVAILITY, CAQH],
    21: [("MedStar Family Choice (Maryland): become a provider", "https://www.medstarfamilychoice.com/maryland-providers/become-a-credentialed-provider"),
         ("MedStar Family Choice DC: become a provider", "https://www.medstarfamilychoicedc.com/providers/become-a-provider"), CAQH],
    22: [("Maryland Physicians Care: become a provider", "https://marylandphysicianscare.com/become-a-provider/"), CAQH],
    23: [("MultiPlan / Claritev: join our network", "https://www.claritev.com/support/providers/"), CAQH],
    24: [("VA Community Care Network: for providers", "https://www.va.gov/COMMUNITYCARE/providers/Community-Care-Network.asp"),
         ("Optum VA Community Care (Region 1)", "https://vacommunitycare.com/")],
}

# What each payer asks for and how to apply (practitioner, medical network).
APPLY_STEPS: dict[int, list[str]] = {
    0: ["Check the NPI is correct in NPPES.",
        "Register in the CMS Identity & Access (I&A) system, then sign in to PECOS (the group's I&A must link the provider).",
        "Submit CMS-855I (individual) online in PECOS; add the reassignment of benefits to the group if the provider bills under a group.",
        "Sign the CMS-460 participation agreement if the provider will be a participating provider.",
        "The Medicare Administrative Contractor (MAC) reviews it and sends the PTAN and effective date by letter. Individual practitioners pay no application fee."],
    1: ["Enroll in the state Medicaid program first (state portal below): Medicaid managed care plans require the Medicaid ID.",
        "Then credential with each Medicaid managed care plan separately (most use CAQH)."],
    2: ["Get a One Healthcare ID and sign in to the UnitedHealthcare Provider Portal.",
        "Make sure CAQH ProView is complete, attested and UnitedHealthcare is authorized.",
        "Start the request in Onboard Pro (credentialing and contracting are both required). To add a provider to an existing UHC group contract, choose that option in Onboard Pro.",
        "Track status in Onboard Pro."],
    3: ["Complete and attest CAQH ProView first and authorize Aetna.",
        "Go to Aetna's Provider Onboarding Center: 'I want to join the Aetna network' → 'Medical and Behavioral Health' → enter the Type 1 NPI → 'New Request for Participation'.",
        "Groups: submit a separate request for each provider. Save the Request ID to resume later.",
        "Credentialing starts after the contract is signed; Availity is used once participating."],
    4: ["Call Cigna Provider Services 1-800-882-4462 (1-800-88Cigna) and choose the credentialing option: they screen basic eligibility first.",
        "Keep CAQH current and authorize Cigna; sign the participation agreement.",
        "Cigna re-credentials about every 3 years."],
    5: ["Each state has its own Blue plan: use the state link below, or find the plan at bcbs.com.",
        "Most Blue plans use CAQH plus their own contracting application; many now use Availity for enrollment."],
    6: ["Make sure Humana can access the CAQH ProView profile.",
        "Email your regional Humana representative with the subject 'Join Humana's medical network' (links on Humana's join page).",
        "Complete the credentialing application in Availity Essentials when asked; Humana sends a letter with the effective date."],
    7: ["Molina contracts state by state: open the Molina site for the provider's state and use 'Join Our Network'.",
        "CAQH must be active and attested. Some states require the state Medicaid ID first.",
        "Credentialing usually takes 60 to 90 days after the paperwork is returned."],
    8: ["Ambetter (Centene) contracts by state: open the state page and fill in the Become a Provider form.",
        "Ambetter reviews the request (about 20 business days in some states), then contracting takes about 60 to 90 days."],
    9: ["The provider must first be TRICARE-authorized (certified).",
        "To join the network, credential and contract with the regional contractor: East: Humana Military; West: TriWest.",
        "Since 2025 Arkansas, Illinois, Louisiana, Oklahoma, Texas and Wisconsin are in the West region."],
    10: ["The group must be enrolled in Medicare (CMS-855B) and the provider enrolled (CMS-855I), or both enrolling at the same time.",
         "In PECOS, open the provider's or group's enrollment and add a reassignment in the Reassignment topic. The CMS-855R form was discontinued: reassignments are reported on the CMS-855I.",
         "The provider and the group's authorized or delegated official both sign.",
         "The MAC (Maryland and DC: Novitas, Jurisdiction L) confirms the reassignment; record the effective date."],
    11: ["No CMS-855 is needed: the provider must already have an active Medicare Part B PTAN.",
         "Use Palmetto GBA's Railroad Medicare PTAN Lookup and Request Tool to look up or request the RR PTAN.",
         "Or fax a request on practice letterhead (provider name, NPI, Part B PTAN) to 803-382-2415. Processing takes up to 30 days.",
         "The RR PTAN is effective from the Part B PTAN date. After it arrives, set up EDI with Railroad Medicare separately. Provider enrollment line: 888-355-9165, option 3."],
    12: ["The group needs its own Railroad Medicare PTAN, based on the group's Part B PTAN.",
         "Request it in Palmetto GBA's PTAN Lookup and Request Tool (enrolled under the group's Tax ID).",
         "Make sure the provider is reassigned to the group in Medicare first."],
    13: ["Maryland Medicaid uses MPRIME since October 13, 2026 (it replaced ePREP). Create a new MPRIME user account.",
         "Submit a new individual enrollment in MPRIME (NPI, Maryland license, DEA/CDS if prescribing).",
         "Record the Maryland Medicaid number: Maryland HealthChoice MCOs (Priority Partners, MedStar, Wellpoint, Aetna Better Health, MPC) require it before credentialing."],
    14: ["The group must be enrolled in Maryland Medicaid.",
         "The group adds the rendering provider to its account by NPI; the provider accepts the affiliation (ePREP worked this way: confirm the steps in MPRIME).",
         "Both the group NPI and the rendering provider's NPI on claims must be enrolled."],
    15: ["Create an account in the DC Provider Data Management System (dcpdms.com) and start an individual enrollment.",
         "Upload the DC license, DEA/DC CSR, malpractice and W-9; sign the provider agreement.",
         "Maximus checks the application is complete, then DHCF approves it. Record the DC Medicaid ID; billing is on medicaid.dc.gov."],
    16: ["The group must be enrolled in DC Medicaid (group/institution application in PDMS; an application fee applies).",
         "Once both the group and the provider are approved, add the provider on the group's affiliation screen in PDMS."],
    17: ["Get the Maryland Medicaid number first.",
         "Use 'Join our network' on Aetna Better Health of Maryland's provider site; contracting and credentialing are separate and both must finish.",
         "A Network Relations Manager is assigned; complete the orientation before seeing members. Aetna credentialing status line: 1-800-353-1232."],
    18: ["Get the Maryland Medicaid number first.",
         "Fill in the online Letter of Interest on Johns Hopkins Health Plans' provider site (also used to add a plan to an existing contract).",
         "Credentialing uses the Maryland Uniform Credentialing Form through CAQH. Up to 120 days; for a new provider in a participating group, claims are paid at the group rate meanwhile.",
         "If terminated, a provider must wait one year to reapply."],
    19: ["Complete CAQH ProView, attest, and authorize CareFirst.",
         "Request credentialing on CareFirst's professional credentialing page (CareFirst serves Maryland, DC and Northern Virginia).",
         "Sign the CareFirst participation agreement. Older manuals list credentialing phone 877-269-9593."],
    20: ["For the Medicaid plan, get the Maryland Medicaid number first.",
         "Complete CAQH and authorize Wellpoint; submit the enrollment request in Availity (Payer Spaces → Wellpoint → Provider Enrollment).",
         "Credentialing questions: the Maryland credentialing team (see Wellpoint's credentialing page). Wellpoint re-credentials every 3 years."],
    21: ["Maryland: a Maryland Medicaid number is required before applying. Submit the New Provider/Group Interest Form or call Provider Relations 800-261-3371, option 5.",
         "DC: submit the interest form or call 855-798-4244, and authorize MedStar Family Choice DC in CAQH. Credentialing finishes within 120 days of their notice.",
         "Specialists need unrestricted privileges at a participating hospital."],
    22: ["Get the Maryland Medicaid number first.",
         "Send a non-binding letter of intent to MPC's Contracting Department (1201 Winterson Road, 4th Floor, Linthicum Heights, MD 21090; see the page for the fax).",
         "PCPs and OB/GYNs have a site audit and chart review, then credentialing. Provider services: 1-800-953-8854."],
    23: ["MultiPlan is now called Claritev. Use 'Want to join our network?' on its provider support page.",
         "Send the credentialing application WITH a completed and signed provider contract; some states allow the state credentialing form.",
         "Questions: Service Operations 1-800-950-7040. MultiPlan is a PPO network rented by other plans, not an insurer."],
    24: ["Joining is not automatic: sign up with the regional administrator. Region 1 (Maryland, DC, Virginia and others) is Optum: 888-901-7407.",
         "The VA is replacing the CCN contracts in 2026: confirm which administrator applies before signing.",
         "Dental uses a separate administrator."],
}

# Medicare Administrative Contractor by state (Part B).
MAC = {
    "MD": ("Novitas Solutions (JL)", "https://www.novitas-solutions.com/"),
    "DC": ("Novitas Solutions (JL)", "https://www.novitas-solutions.com/"),
    "NJ": ("Novitas Solutions (JL)", "https://www.novitas-solutions.com/"),
    "TX": ("Novitas Solutions (JH)", "https://www.novitas-solutions.com/"),
    "MA": ("NGS: National Government Services (JK)", "https://www.ngsmedicare.com/"),
    "NY": ("NGS: National Government Services (JK)", "https://www.ngsmedicare.com/"),
    "IL": ("NGS: National Government Services (J6)", "https://www.ngsmedicare.com/"),
    "VA": ("Palmetto GBA (JM)", "https://www.palmettogba.com/jm"),
    "FL": ("First Coast Service Options (JN)", "https://www.fcso.com/"),
    "CA": ("Noridian (JE)", "https://med.noridianmedicare.com/web/jeb"),
}

# State links: payer index -> links; "license" -> license lookup; "cds" -> state controlled substance registration.
STATE_LINKS: dict[str, dict] = {
    "MD": {
        1: MD_MEDICAID, 5: [("CareFirst: professional credentialing", "https://www.carefirst.com/professionalcredentialing")],
        "license": ("Maryland Board of Physicians: license lookup (nurse practitioners: Maryland Board of Nursing)", "https://www.mbp.state.md.us/bpqapp/"),
        "cds": ("Maryland CDS registration (OCSA): apply online", "https://egov.maryland.gov/mdh/cds"),
    },
    "DC": {
        1: DC_MEDICAID, 5: [("CareFirst: professional credentialing", "https://www.carefirst.com/professionalcredentialing")],
        "license": ("DC Health: license verification", "https://beta.dc.gov/services/verification-health-license"),
        "cds": ("DC Health: controlled substance registration", "https://dchealth.dc.gov/node/155142"),
    },
    "MA": {
        1: [("MassHealth: register on POSC", "https://www.mass.gov/how-to/register-as-a-masshealth-provider-on-the-provider-online-service-center-posc")],
        5: [("Blue Cross Blue Shield of MA: become a provider", "https://provider.bluecrossma.com/ProviderHome/portal/home/office-resources/enrollment")],
        "plans": [("Point32Health (Harvard Pilgrim / Tufts): join", "https://www.point32health.org/provider/network-plans/join-the-network"),
                  ("Massachusetts uniform credentialing application (IMA)", "https://www.massmed.org/Practice-Support/Practice-Management/Practice-Ownership-and-Operations/Massachusetts-Uniform-Credential-Applications/")],
        "license": ("MA Board of Registration in Medicine: verify license", "https://www.mass.gov/how-to/verify-a-physician-or-acupuncture-license"),
        "cds": ("MA Controlled Substances Registration (MCSR)", "https://www.mass.gov/how-to/apply-for-or-renew-a-practitioner-mcsr"),
    },
    "NJ": {
        1: [("NJ Medicaid (NJMMIS): provider enrollment", "https://www.njmmis.com/providerEnrollment.aspx")],
        5: [("Horizon BCBS NJ: join our networks", "https://www.horizonblue.com/providers/join-our-networks")],
        "license": ("NJ Division of Consumer Affairs: license verification", "https://newjersey.mylicense.com/verification/"),
        "cds": ("NJ CDS registration (Division of Consumer Affairs)", "https://www.njconsumeraffairs.gov/ocds"),
    },
    "VA": {
        1: [("Virginia Medicaid: PRSS provider enrollment", "https://vamedicaid.dmas.virginia.gov/provider")],
        5: [("Anthem (Virginia): join our network", "https://providers.anthem.com/virginia-provider/join-our-network")],
        "license": ("Virginia DHP: license lookup", "https://dhp.virginiainteractive.org/Lookup/Index"),
    },
    "TX": {
        1: [("Texas Medicaid (TMHP): provider enrollment (PEMS)", "https://www.tmhp.com/topics/provider-enrollment")],
        5: [("BCBS of Texas: provider network", "https://www.bcbstx.com/provider/network")],
    },
    "CA": {1: [("Medi-Cal: PAVE portal", "https://www.dhcs.ca.gov/provgovpart/Pages/PAVE.aspx")]},
    "NY": {1: [("New York Medicaid (eMedNY): provider enrollment", "https://www.emedny.org/info/ProviderEnrollment/")]},
    "IL": {
        1: [("Illinois Medicaid: IMPACT enrollment", "https://hfs.illinois.gov/impact.html")],
        5: [("BCBS of Illinois: join our network", "https://www.bcbsil.com/provider/network/join_bcbsil_network.html")],
    },
    "FL": {1: [("Florida Medicaid: provider enrollment", "https://portal.flmmis.com/flpublic/Provider_Enrollment/tabId/77/Default.aspx")]},
}


def _l(x: tuple[str, str]) -> dict:
    return {"label": x[0], "url": x[1]}


def enrollment_links(payer: int, state: str) -> list[dict]:
    st = STATE_LINKS.get(state or "", {})
    out = [_l(x) for x in st.get(payer, [])]
    if payer in (0, 10) and state in MAC:
        out.append({"label": f"Medicare contractor for {state}: {MAC[state][0]}", "url": MAC[state][1]})
    out += [_l(x) for x in PAYER_LINKS.get(payer, [])]
    if payer in (1, 5) and st.get("plans"):
        out += [_l(x) for x in st["plans"]]
    seen, uniq = set(), []
    for x in out:
        if x["url"] not in seen:
            seen.add(x["url"])
            uniq.append(x)
    return uniq


def state_link(state: str, key: str) -> dict | None:
    x = STATE_LINKS.get(state or "", {}).get(key)
    return _l(x) if x else None
