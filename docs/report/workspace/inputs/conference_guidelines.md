# Conference / Report Guidelines (DIU ITM final-year project report)

The target is not a conference paper. It is an undergraduate project report submitted to the Department of
Information Technology \& Management, Daffodil International University, and it must match the department's own
template — a colleague's accepted report, `FabriLink-Project-Report.pdf`, supplied by the author and used as the
format and style reference.

## 1. Mandatory structure (exact, in this order)

Frontmatter, numbered in lower-case roman:

1. Title page (unnumbered)
2. Letter of Approval (ii)
3. Acknowledgement (iii)
4. Dedication (iv)
5. Abstract / Executive Summary (v) — five labelled paragraphs: **Background**, **Objectives**, **Methodology**,
   **Results**, **Conclusions**, then a **Keywords** line
6. Table of Contents (vi)
7. List of Figures
8. List of Tables
9. List of Abbreviations (two-column table)

Body, numbered in arabic from 1, six chapters:

- **CHAPTER 1: INTRODUCTION** — 1.1 Background · 1.2 Motivation · 1.3 Objectives · 1.4 Expected Outcomes ·
  1.5 Report Layout
- **CHAPTER 2: BACKGROUND** — 2.1 Introduction to the Problem Domain · 2.2 Comparative Studies · 2.3 Scope of the
  Project · 2.4 Challenges
- **CHAPTER 3: REQUIREMENT SPECIFICATION** — 3.1 Business Process Modeling · 3.2 Requirement Collection and
  Analysis · 3.3 Use Case Modeling and Description · 3.4 Activity Diagram · 3.5 Sequence Diagram · 3.6 Gantt Chart ·
  3.7 SWOT Analysis · 3.8 Design Requirements · 3.9 Financial Plan (3.9.1 Project Budget Breakdown, 3.9.2 Cost-Benefit
  Analysis, 3.9.3 Funding Sources)
- **CHAPTER 4: DESIGN SPECIFICATION** — 4.1 Front-End Design · 4.2 Back-End Design · 4.3 Interaction Design and UX ·
  4.4 Implementation Requirements
- **CHAPTER 5: IMPLEMENTATION AND TESTING** — 5.1 Implementation of Database · 5.2 Implementation of Front-End Design ·
  5.3 Implementation of Interactions · 5.4 Testing Implementation · 5.5 Test Results and Reports
- **CHAPTER 6: CONCLUSION AND FUTURE SCOPE** — 6.1 Discussion and Conclusion · 6.2 Scope for Future Developments

Then **REFERENCES** (APA 7th, alphabetical, hanging indent) and **APPENDIX A: PROJECT REFLECTION** with
A.1 Individual Reflections and A.2 Team Contribution Summary (Table A.1).

## 2. Sections deliberately changed from the reference report

Two documented deviations, both approved by the author during the interview:

- **§3.10 Marketing Strategy is omitted.** The reference report is a commercial marketplace and carries a marketing
  strategy (target market, value proposition, 4Ps, go-to-market, KPIs). DIU Admission is an internal institutional
  platform, not a product for sale, so a marketing chapter would be fabricated filler. The author asked for it to be
  removed. The table of contents therefore ends Chapter 3 at 3.9.
- **§3.9 Financial Plan is retained but built from the real architecture.** Rather than copying commercial revenue
  assumptions, the budget is derived from the components the codebase actually uses: AI model API usage, server
  infrastructure, domain registration, database maintenance, and supporting tools (object storage, transactional
  email, monitoring). All figures are stated in BDT at an explicit exchange rate and labelled as estimates.

Everything else in the structure must match the reference report section for section.

## 3. Formatting

- A4, 12 pt Times-like serif body, one-and-a-half line spacing, 1 inch top/bottom, 1.25 inch left, 1 inch right.
- Chapter headings: `CHAPTER n` on one line, the chapter name in upper case on the next, centred.
- **Footer on every page**: page number on the left, `©Daffodil International University` on the right. No header rule.
- Figures: caption below, numbered `Figure <chapter>.<n>`, centred, small font, referenced in the text as
  `Figure 3.4` (never "the figure below").
- Tables: caption above, numbered `Table <chapter>.<n>`, `booktabs` rules (no vertical lines), referenced in the text
  as `Table 3.1`.
- Body prose is formal academic English, third person, no first-person plural ("we built") — use the passive or
  "this project". Paragraphs are justified.
- British spelling throughout (organise, behaviour, licence, centred).

## 4. Content rules specific to this report

- **Every number must be traceable.** Test counts, timings, percentiles, table counts, API operation counts and page
  counts come from `experimental_log.md`, which records the command that produced each figure. No number may be
  invented, rounded up, or implied.
- **Distinguish measured results from design targets.** Where a target was not measured (the 2,000-concurrent load
  run, the deadline submit storm, the 30,000-result release, the JavaScript bundle budget), say so explicitly in
  Chapter 5 and in Chapter 6. This honesty is a graded property of the report, not a weakness to hide.
- **Honesty about the limits of browser-based proctoring is required.** State plainly that a browser can detect and
  record but cannot prevent a second device, and that Safe Exam Browser in LAB mode plus human supervision is what
  closes that gap.
- **Never present the platform as an admission decision-maker.** It scores an aptitude test and recommends an
  eligibility category; the university decides admission.
- **Diagrams are real models of this system**, not generic illustrations: the business process has the four staff
  roles and the candidate; the ER diagram has the actual entities from `shared`/`server/db`; the sequence diagram
  shows a real message exchange from the exam channel.
- **Screenshots are of the running application.** Captions describe what is visible in that screen.

## 5. Length

80–120 pages of body text including figures and tables, typical for a DIU ITM final-year project. The reference
report is 48 pages; this report is longer because the system has more modules (question governance, integrity engine,
scheduled release, analytics), each of which needs its own treatment.

## 6. References

APA 7th edition. Cite the standards and literature the design actually rests on: REST architectural style, JWT,
BPMN and UML specifications, software engineering texts, the OWASP ASVS, plus the official documentation of each
technology used. Every citation must correspond to a real, checkable work. Do not cite anything that cannot be
verified.