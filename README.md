# GovGraph — Evidence-First Record Consistency & Graph Verification Engine

GovGraph helps public benefit and civic verification officers detect cross-document contradictions, outdated certificates, missing statutory records, and duplicate filings across citizen applications—**without black-box AI decisions or automatic identity merging**.

> **Note:** All citizen profiles, case numbers, and documents included in this repository are fictional test data for evaluation. GovGraph does not connect to live government registries.

---

## 1. Problem Statement

Public welfare programs—such as Ration Cards, Housing Assistance, Social Pensions, Income Certificates, and Disability Benefits—require citizens to submit multiple documents issued by disconnected offices (civil identity registries, municipal revenue offices, utility bureaus, and self-declared intake forms).

Officers reviewing these dossiers face four structural challenges:
1. **Fragmented Manual Cross-Checking**: Verifying income, dates of birth, addresses, and household rosters across PDFs page-by-page is slow and error-prone.
2. **False Positives on Legitimate Life Events**: Standard keyword or exact-match checks wrongly penalize citizens for documented changes over time (e.g., moving residences, annual salary growth, marriage surname updates, or newborn dependents) and minor OCR scan noise (`1`/`I`, `5`/`S`).
3. **Recency Traps**: Naive "latest-date-wins" logic allows a newer self-declared application form to override an active statutory certificate issued by a revenue authority.
4. **Unsafe Entity Merging**: Automated deduplication often collapses distinct citizens who share a name or address into a single record, corrupting household eligibility histories.

---

## 2. Our Solution

GovGraph turns unstructured application packets into a verifiable **Evidence Property Graph** paired with a **Deterministic Verification Engine** and a streamlined officer adjudication workflow:

1. **Document Ingestion & Canonical Normalization (`/documents`, `lib/gemini-extractor.ts`, `lib/normalization.ts`)**
   - Accepts PDFs, images, or structured record text. Uses Gemini (`gemini-4-hydrogen`) for structured OCR when `GEMINI_API_KEY` is configured, with a zero-dependency deterministic PDF/text extraction fallback.
   - Normalizes Indian Rupee values (`₹`, `Rs.`, `lakh`, monthly-to-annual conversion), ISO/DMY dates, street abbreviations, honorific-stripped names, OCR glyph confusions, and `SHA-256` hashed national IDs (always masked in the UI).
2. **Immediate Cross-Document Consistency Verification (`lib/verification-engine.ts`)**
   - Uploading a document immediately runs 10 deterministic rule checks (`GG-ID-001` through `GG-ENT-010`) against all existing records in the case dossier and surfaces flagged discrepancies directly beneath the upload bar with side-by-side citations (`fileName`, page number, issue date, and normalized values).
3. **Interactive Evidence Graph Explorer (`/graph`, `@xyflow/react`)**
   - Renders every case as a navigable property graph connecting `Applicant → Documents → Extracted Facts → Addresses / Family Members → Conflicts / Cross-Application Links`.
   - Includes **Conflicts Only** isolation, **Household View**, side-by-side **Case Comparison**, and a node-level **Evidence Inspector**.
4. **Officer-in-the-Loop Case Review & Immutable Audit Trail (`/review`, `/audit`)**
   - Supports formal adjudications (`Accept Explanation`, `Request Clarification`, `Field Verification`, `Resolve Discrepancy`) with mandatory written justification notes, senior-officer sign-off enforcement on critical findings, downloadable verification reports, and chronological audit logging.

---

## 3. Why GovGraph Is Novel

| Innovation | Conventional Verification / AI Tools | How GovGraph Solves It |
| --- | --- | --- |
| **Strict AI-to-Rule Separation** | Prompt an LLM to "detect fraud" or score applicants directly, creating unexplainable hallucinations | **LLMs never adjudicate or score fraud.** Gemini is strictly confined to structured OCR extraction and optional evidence-cited summaries. Every finding comes from deterministic, auditable TypeScript/Python rule code. |
| **Source-Authority Hierarchy (`lib/source-authority.ts`)** | Blindly compares fields or assumes the newest document date is correct | Ranks each document class per government service across four tiers (`authoritative`, `corroborating`, `declared`, `unverified`) with validity windows—preventing a newer intake form from overriding a statutory income certificate, and escalating conflicts between two active authoritative sources. |
| **Temporal Continuity & OCR Resilience** | Flags every difference as fraud, burying officers in false alerts | Evaluates time gaps, supporting notes, and OCR glyph confusion (`normalizeOcrName`) to classify documented life progressions (`GG-TMP-008`, low severity) separately from true contradictions. |
| **Non-Merging Entity Resolution Safeguards** | Auto-merges records with matching names or addresses | Applies `insufficient_evidence_do_not_merge` when homonyms have distinct National IDs/DOBs, and flags true overlaps (`GG-ENT-010`) as `possible_duplicate` candidates for human review without altering citizen identities. |
| **Multi-Application Intelligence (`lib/multi-application-intelligence.ts`)** | Reviews each benefit application in isolation | Links co-applicants via documentary kinship or shared residence across services without conflating unrelated flatmates/shared buildings with a single household. |

---

## 4. Verification Rules Reference

| Code | Discrepancy Type | Policy & Threshold |
| --- | --- | --- |
| `GG-ID-001` | `name_variation` | Normalized token-sort similarity below threshold (ignoring middle-initial expansions and minor OCR glyph noise) |
| `GG-ID-002` | `dob_conflict` | Exact ISO date-of-birth agreement required across identity and intake records |
| `GG-RES-003` | `address_inconsistency` | Canonicalized address mismatch below threshold without relocation continuity |
| `GG-FIN-004` | `income_mismatch` | Annualized income (`₹`) variance exceeding configured tolerance (`15%` default; `≥ 35%` escalates to `critical`) |
| `GG-FAM-005` | `family_composition_difference` | Household headcount divergence between application form and ration card |
| `GG-FAM-006` | `relationship_inconsistency` | Same named household member assigned conflicting kinship roles across documents |
| `GG-TMP-007` | `outdated_record` | Expired certificate or record exceeding configured staleness window (`365` days default) |
| `GG-TMP-008` | `temporal_change` | Legitimate longitudinal life event (relocation, increment, marriage update, newborn addition) |
| `GG-DOC-009` | `missing_required_info` | Missing mandatory statutory dossier documents or required identity attributes |
| `GG-ENT-010` | `possible_duplicate` | Overlapping identity across concurrent applications surfaced for human review without auto-merging |

---

## 5. How Evaluators Can Run the Project from GitHub

### Prerequisites
- **Node.js 20+** and **npm** (required)
- **Optional:** A `GEMINI_API_KEY` from Google AI Studio if you want Gemini Vision OCR for scanned binary PDFs/images and AI-generated evidence briefs. **The app works completely offline/without an API key** using its built-in deterministic PDF & text extractor.

### Step 1: Clone and Install Dependencies
```bash
git clone <your-github-repo-url>
cd <repo-folder>
npm install
```

### Step 2: Configure Environment Variables
```bash
cp .env.example .env
```
In `.env`:
- Leave `GEMINI_API_KEY="MY_GEMINI_API_KEY"` as-is to use the built-in deterministic PDF parser, **or** paste your Gemini API key to enable multimodal OCR + evidence summaries.
- `SESSION_SECRET` is optional in development (ephemeral HMAC secret is generated automatically).

### Step 3: Run the Application
```bash
npm run dev
```
Open **[http://localhost:3000](http://localhost:3000)** in your browser.

*(Optional)* Build and run in production mode:
```bash
npm run lint
npm run build
npm start
```

*(Optional)* Run the deterministic verification & entity-resolution unit tests:
```bash
npx tsx --test lib/verification-engine.test.ts
```

*(Optional)* Full multi-service stack (Next.js + FastAPI + PostgreSQL + Neo4j) via Docker Compose:
```bash
docker compose up --build
```
- Web UI: `http://localhost:3000`
- FastAPI Docs: `http://localhost:8000/docs`
- Neo4j Browser: `http://localhost:7474`

---

## 6. 2-Minute Evaluator Walkthrough

GovGraph boots pre-loaded with case **`GG-2026-1035` (Ethan Kerr — Ration Card)** and an included verification PDF at `public/demo/Ethan_Kerr_Income_Certificate_2026.pdf` (also downloadable directly at `/demo/Ethan_Kerr_Income_Certificate_2026.pdf` while the server is running).

1. **Inspect Baseline (`/` Dashboard)**
   - Confirm **`GG-2026-1035`** starts with `5` baseline documents and `0` open findings (`₹2,44,000` declared annual income).
2. **Upload Conflicting Document (`/documents`)**
   - Select **Document Type**: `Income Certificate`.
   - Choose `public/demo/Ethan_Kerr_Income_Certificate_2026.pdf` (`Rs. 6,18,000` verified income) and click **Upload & Check**.
   - GovGraph extracts all fields and immediately displays a **Critical `GG-FIN-004` Income Discrepancy** card (`60.5%` variance: `₹2,44,000` vs `₹6,18,000`) with exact page citations.
3. **Trace Evidence Graph (`/graph`)**
   - Click **Inspect in Graph** from the discrepancy card. Toggle **Conflicts Only** to isolate the exact document → fact → conflict path.
4. **Officer Adjudication (`/review`)**
   - Click **Resolve Discrepancy**, enter a mandatory officer justification note, and record a decision (`Request Clarification` or `Resolve`). Verify the timestamped entry appears in **Audit Trail** (`/audit` via the **Menu** drawer).
5. **Reset Workspace (`/settings`)**
   - Open **Menu → Settings** and click **Reset Workspace** at any time to restore `GG-2026-1035` back to its clean baseline.

---

## 7. Tech Stack & Project Structure

- **Frontend**: Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS v4, `@xyflow/react`, `lucide-react`, `recharts`
- **Backend / API**: Next.js Route Handlers (`app/api/*`) + optional Python FastAPI service (`backend/app/main.py`)
- **AI SDK**: `@google/genai` (`gemini-4-hydrogen`) strictly for structured OCR & advisory summaries
- **Core Modules**:
  - `lib/verification-engine.ts` — 10 deterministic cross-document checks & graph builder
  - `lib/source-authority.ts` — Configurable source-authority tiers & temporal resolution
  - `lib/multi-application-intelligence.ts` — Cross-application household/co-residency analysis
  - `lib/normalization.ts` — Name, address, date, Indian Rupee (`₹`), OCR, and hashed ID normalization
  - `lib/gemini-extractor.ts` — Gemini structured extraction + deterministic PDF text fallback
  - `lib/store.ts` — Persistent JSON workspace store, RBAC, audit logging, and verification reports
