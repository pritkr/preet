# LNMU — Result Portal Exposure & Number-Format Research

Date: 24 Dec 2026 · Method: 6 parallel read-only research agents + direct GET inspection.
No real roll/registration number was submitted to any result endpoint; no login attempted; no personal record reproduced.
Confidence tags: H = high, M = medium, L = low.

---

## 1. Identifier formats (LNMU)

Official rule (AQAR 6.2.3; Feb-2026 tender): registration number = **year of admission + college code + department + course/programme code**, constant for the whole tenure. Digit positions are NOT officially published — decoded below from samples.

### 1.1 Registration / university roll number (12-digit, current)
`YY | CCC | XXX | SSSS` — adm. year · college code (3) · batch-specific programme/subject block (3) · serial (4).  [H]

| sample | decode |
|---|---|
| 233112010381 | 23 \| 311 \| 201 \| 0381 (R.K. College) |
| 202114046399 | 20 \| 211 \| 404 \| 6399 (M.R.M. College) |
| 212071035652 | 21 \| 207 \| 103 \| 5652 |
| 182060100082 | 18 \| 206 \| 010 \| 0082 |
| 223114010038 | 22 \| 311 \| 401 \| 0038 |
| 231034051825 | 23 \| 103 \| 405 \| 1825 (G.D. College) |
| 173021100370 | 17 \| 302 \| 110 \| 0370 |
| 194020101676 | 19 \| 402 \| 010 \| 1676 |
| 192080100721 | 19 \| 208 \| 010 \| 0721 |
| 193090100277 | 19 \| 309 \| 010 \| 0277 |
| 211024006517 | 21 \| 102 \| 400 \| 6517 |

Older 10–11 digit: `YY|CCC|DD|NNNN` (e.g. 20207035623 = 20|207|03|5623; 18102006351 = 18|102|00|6351; 1640900813 = 16|409|00|813).  [M]

### 1.2 College codes — 3 digits, district clustered
101–106 Begusarai · 201–213 Darbhanga · 301–313 Madhubani · 401–415 Samastipur.
Known anchors: 101 APSM Barauni · 204 C.M. Science College · 401 A.N.D. Sahpur Patori · 409 Samastipur College · 309 L.N. Janta College · 311 R.K. College · 210 M.L.S.M. College · 224 Maharaj Mahesh Thakur Mithila College.
The `01, 02, 03…` on the university's "Constituent Colleges" page is a web serial, **not** the code.  [H]

### 1.3 The 3-digit programme/subject block (XXX) — renumbered per batch
- 2019 rolls: 010=Arts, 040=Commerce, 070=Science
- 2020–21: 1xx=Arts, 4xx=Commerce, 7xx=Science
- 2022–23: 1xx=Commerce, 4xx=Science, 3xx/5xx/6xx=Arts
- Subject anchors: 700=Botany · 101=B.Com (Accountancy & Finance) · 504=BA Hons History (2022) · 104=BA Hons History (2019) · 070=B.Sc Hons Zoology (2018)
**No stable public subject-code table exists** → subject cannot be derived reliably from the number.  [H/M]

### 1.4 University roll number (exam roll)
Separate series from registration. 3-year annual batches: roll-year = admission + 1 (Part-I exam year); same college+subject prefix, independent serial. 4-year semester batches (2023-27 onwards): roll-year = admission year.  [H]

### 1.5 Enrolment number (2026+ Samarth)
Format: `26LNMU…` = year + "LNMU" + digits (digit count not officially stated). It is the Samarth username. Not a registration number.  [H]

### 1.6 College roll (college-issued, not university)
e.g. `RKC/24-28/BCOM/ACC/37` = college abbrev. / session / programme / subject / serial. Per-college regex only.  [L]

### 1.7 Other identifiers to reject from autofill
`26REG…` account reference ID · `LMNU…` form number · 6-digit application number · marksheet no.

---

## 2. Exposure map (LNMU)

### 2.1 lnmuniversity.com/LNMU_ERP — 15 ASP.NET WebForms result pages — **roll no only**
POST to self + `__VIEWSTATE/__VIEWSTATEGENERATOR/__EVENTVALIDATION`, single field `txtRollNo`; no DOB, no captcha, no login (verified from HTML; no POST sent).  [H]
Pages: SearchResultFirstPart(.aspx, _21_24, _22_25, new/_23_26), SearchResultSecondPart_20_23, _21_24, SearchResult_II_2225, ugpartIII, ugpartIII_2020_2023, ugpartIII_2021_2024, ugpartIII_22_25, Search_UgPartIII_Result, SearchResult_NC_25, SearchResult_NC_25_I, StudentUGResultLogin.

### 2.2 res.lnmuniversity.com — new unified result system (JSON APIs, no auth)
- Search pages require **Roll No + DOB**: SearchResult, SearchResult2327, SearchResult2428, SearchResult2529; NC variants add Semester; legacy `SearchNCResult` = Roll No + Semester only.
- APIs (from page JS): `GET /api/ResultApi/GetResultSummary?rollno=&dob=`, GetResultSummary2428, GetFullResult2428?sno&rollNo&dob, VerifyResult2428, GetSemesters2529, CheckResultUpdated2529.
- HTTP 429 handling exists in JS ("Too many requests…").
- Fake-input probe → `{"success":false,"message":"Roll No or Date of Birth is incorrect."}`
- Grade card shows: Name, Father/Mother name, Roll No, DOB, College, Course, subject marks, SGPA/CGPA, verifyToken.
- Root = staff console "ResultMaster Login (TTSPL)" (email/password, roles SuperAdmin/Admin/Operator).
- lnmu.ac.in/exam-result = Cloudflare managed challenge (403).  [H]

### 2.3 lnmuexam.ucanapply.com — declared-results (Livewire, no login)
Public catalogue; detail page asks only **Permanent Roll No.** (OTP disabled, no captcha observed).  [H]

### 2.4 lnmuedu.com/Result.asp — Course + Regd No + DOB.  [H]

### 2.5 Public status PDFs
`lnmuniversity.com/LNMU_ERP/status/application_*.pdf`, `lnmu.ac.in/upload/application_status/*.pdf` → columns S.N, Roll No, Stream, Degree, Result, date.

---

## 3. Peer Bihar universities (result-check credentials)

| University | Portal | Required fields | Captcha |
|---|---|---|---|
| BRABU | result.brabu.ac.in (legacy) | roll only (oldest) → roll+reg+college (newer); PG adds subject | yes on newer |
| BRABU | result.braburesults.com | course, session, semester, college + "Roll/Reg No" | yes |
| PPU | lu.indiaexaminfo.co.in/result_patliputra.aspx | session, exam type, course, Roll No, Father/Mother name | no |
| Magadh (E&S RD) | magadhuniversityonline.in/examination-results | Enrollment Number only | no |
| Magadh | magadhonline.in/marksheet/sem-* | Reg No (11) + Exam Roll No | some routes |
| TMBU | tmbuniv.ac.in (behind bot wall) | course→college→roll (per guides) | bot wall |
| JPU | jpv.ac.in/exam-results (Wix) | Search by Roll Number | no |
| BNMU | bnmuumis.in / studentportal.bnmuumis.in | login user+password; roll/college code/reg per exam | CF |
| KSDSU | ksdsu.ucanapply.com | Roll No + Session + Course Type + Course + Semester + Result Type | no |
| MMHAPU | PDF lists | — | — |
| VKSU | vksuexams.com/results.aspx | Registration No + DOB | no |
| Patna Univ | result.pup.ac.in | Exam Roll No | — |
| Munger | application.mungeruniversity.ac.in | Roll No + College | — |
| BEU | beu-bih.ac.in/result-one | Registration No | — |

Formats: BRABU roll 12-digit (251540409085), reg 15-digit (154101040908525); PPU roll + parent name; etc.  [H/M]

---

## 4. Public documents (bulk exposure)

- 2024-28 UG 1st selection list (22-Jun-20248243.pdf): ~2,090 pages, **131,669 rows** — S.No, Registration ID, Candidate Name, Father, Mother, PH, DOB, College Code+Name, Category, Gender, Alloted Category, Merit, Major Subject, Preference.  [H]
- 2nd list (10-Jul-20247265.pdf): 11,988 rows same schema. 2023 list (27.5 MB): FormId, Name, Father, Gender, Category, Domicile, Marks, DOB, Alloted Colcode, Subject.
- 2026 merit-list portal: subject-wise PDFs — Application No, Name, Email, Category, Gender, College, Course, Rank.  [H]
- AQAR 5.1.1.pdf: research fellows with **mobile numbers**.
- Marksheet-status notice (07-Jan-20253060.pdf): University_RegNo, MarksheetNo, Student_Name, Father_Name (10k+ rows in parsed prefix).
- studenterp provisional-migration marksheet PDFs under opaque tokens: Reg No, Roll No, marks, name.
- No Aadhaar/full address seen in official LNMU lists; email (merit lists) and phone (AQAR) are the contact leaks.

---

## 5. Leaked artifacts found on GitHub (do not use as data source)
- `lnmuniversityofficial/lnmuresultupdater`: final.db 25 MB — table `students`: **471,708 rows (rollno, dob)**; final.xlsx; calls `POST https://lnmuniversity.com/ugentrance23/photo/Manager.aspx/ExecuteCustomQuery` {dbName, sqlQuery} against DBlnmu / DBlnmu_25 / Lnmu_ResultMaster / TempDbLnmu; a paid "result updater" flow (UPI).
- `innovationtrove/LNMU_ERP`: committed .env with DB + SMTP credentials (values not reproduced; rotate).
- Not called by me; reported for the university disclosure.

---

## 6. Legal / compliance (summary, not legal advice)
- **DPDP Act 2023 + Rules 2025**: consent (s.6) must be free/specific/informed/unconditional/unambiguous + affirmative action; s.7 legitimate-use list is closed — no "publicly available data" exception. s.8 fiduciary duties; s.9 children (under-18 → verifiable parental consent, no tracking/targeted ads). Penalties: up to ₹250 crore (security safeguards), ₹200 cr (breach notice), ₹200 cr (children), ₹50 cr other.
- Commencement: substantive obligations/penalties scheduled ~13 May 2027 (18 months after 13 Nov 2025 notification). Design now.
- **IT Act**: s.43 (civil; no dishonest-intent needed) for unauthorised access/download; s.66 (dishonest), 66C, 66D, 72.
- **BNS 2023**: 318 cheating, 319 personation, 316 CBT, 336 forgery — relevant only if falsifying/impersonating.
- **Delhi HC, 25 Aug 2025 (Univ. of Delhi v. Neeraj)**: marks/grades/answer sheets are personal information (RTI s.8(1)(j)); not for third-party disclosure.
- **Disclosure route**: letter to Registrar / Controller of Examinations / IT cell (itcell@lnmu.ac.in seen in repo); CERT-In (vdisclose@cert-in.org.in) if unresponsive. Template exists (see agent output).
- Own-result lookup with roll+DOB through the normal flow = low risk. Enumeration, bulk scrape, bypassing controls, storing others' data = risk.
- Never: forging marksheets, impersonation, saving others' results.

---

## 7. Autofill design (no PII database needed)
- **Derivable from number**: admission year (YY), college code → name/type, batch-specific subject block (lookup needed), suggested session.
- **Not derivable**: subject (without code table), current semester, name, DOB, parents, contact.
- **Flow**: pick identifier type → parse + explain → confirm (year/college/session editable via searchable pickers) → programme/semester → verify (portal roll+DOB / OCR doc / institutional OTP / manual) → save with per-field badges: derived / user-entered / verified.
- **Data model**: StudentProfile; StudentIdentifier(type ∈ REGISTRATION|ENROLMENT|UNIV_ROLL|COLLEGE_ROLL|FORM_NO|APPLICATION_NO|ACCOUNT_REF, raw, normalized, isPrimary); Enrolment(collegeCode, programme, session, currentSemester, status); CollegeCode(code PK, name, district, kind, aliases, active); Programme; Session; Semester; CollegeRollPattern(collegeCode, regex, fieldMap). Verification state + provenance per field.
- **Validation**: normalize (trim, NFKC, uppercase, strip spaces/slashes), YY 15..26, CCC in directory else don't guess; 10–12 digit handling: 11-digit new-style YY|CCC|opaque; 12-digit legacy/unknown; OCR confusions O↔0 I↔1 S↔5 B↔8 flag, not auto-correct; session rule: ≥2023 → 4-year YY-(YY+4), ≤2022 → 3-year (YY-(YY+3)), PG 2-year; `^2[4-6]LNMU\d+` = enrolment; `^2[4-6]REG…` = account ref; `^LMNU\d{7}$` = form no.
- **Anti-abuse**: consent first; own record only; server-side check only for logged-in user's identifiers; rate limits + backoff + respect 429; no bulk lookups; no logs of PII; encrypt; 24–72 h retention for pending; deletion/export; minors → parental consent.
- **UX fallbacks**: explain parse failure, college search, switch identifier type, scan doc, manual entry; generic failures; "verify later".

---

## 8. Open questions
- Full current college-code directory including 102,107,108,109 + affiliated colleges.
- Authoritative per-batch 3-digit subject/programme code table.
- Whether registration number = roll number for 2023+ semester batches.
- Exact digit count/structure of 26LNMU… enrolment number.
- Whether LNMU will issue an authorized API/SSO/OTP integration or written permission.

---

## 9. Next steps (proposed)
1. Send responsible-disclosure letter to LNMU IT cell / Registrar (leak list included).
2. Build the no-leak prototype: parser + code tables + consent flow + official-API adapter with rate limits.
3. Request written data-sharing/MOU from university/college for any bulk coverage.
4. Do NOT use final.db / SQL endpoint.
