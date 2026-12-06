# GovGraph — Government Record Consistency Engine

GovGraph is an evidence-based verification platform built for government officers to detect contradictions, outdated records, missing statutory documents, and cross-document inconsistencies across citizen benefit applications.

## Core Principles

- **Deterministic Verification First**: All 10 discrepancy checks run through deterministic rules (`lib/verification-engine.ts` and `backend/app/main.py`). LLMs are strictly scoped to structured OCR/extraction and objective advisory evidence briefs—never to declare fraud or approve/reject cases.
- **Non-Merging Entity Resolution**: Overlapping citizen identities across concurrent applications are linked as `POSSIBLE_DUPLICATE` review candidates without blindly merging citizen records.
- **Temporal Continuity Awareness**: Distinguishes documented life transitions (relocation with lease proof, modest annual wage revision, post-marriage surname update, newborn household expansion) from contradictions to keep the false-positive rate low.

## Application Modules (9 Full Pages)

1. **Dashboard (`/`)**: Total applications, documents processed, extracted facts, open discrepancies, pending officer reviews, discrepancy breakdown chart, synthetic evaluation metrics (Precision, Recall, F1, FPR), priority queue, and recent audit activity.
2. **Applications (`/applications`)**: Live search, status/service/risk filters, new case registration modal, and direct workspace navigation.
3. **Document Processing (`/documents`)**: Upload PDF/images/text or paste record text, paginated document preview, schema-validated extracted & normalized facts, and on-demand consistency re-verification.
4. **Graph Explorer (`/graph`)**: Interactive React Flow property graph connecting Applicant, Documents, Extracted Facts, Addresses, Family Members, Conflicts, and Unmerged Duplicate Candidates with an Evidence Inspector.
5. **Discrepancy Analysis (`/discrepancies`)**: Filter across all 10 discrepancy types, inspect side-by-side conflicting values with document page references and rule citations, and generate advisory evidence briefs.
6. **Case Review (`/review`)**: Human-in-the-loop officer workflow to accept explanations, request clarification, mark for field verification, resolve findings with mandatory justification notes, and transition case status.
7. **Rules Management (`/rules`)**: Enable/disable rules, tune similarity/variance/staleness thresholds per government service (with immediate deterministic re-evaluation), and add custom statutory rules.
8. **Audit Trail (`/audit`)**: Immutable chronological ledger of extractions, findings, officer determinations, rule updates, and status transitions with CSV export.
9. **Settings (`/settings`)**: Officer profile, RBAC user role directory, verification engine configuration, and full per-category synthetic benchmark evaluation report.

## 10 Supported Discrepancy Types

| Code | Discrepancy Type | Rule Policy |
| --- | --- | --- |
| `GG-ID-001` | `name_variation` | Normalized token-sort similarity below threshold (ignoring middle-initial expansions) |
| `GG-ID-002` | `dob_conflict` | Immutable date-of-birth conflict across documents |
| `GG-RES-003` | `address_inconsistency` | Canonicalized address mismatch without relocation continuity |
| `GG-FIN-004` | `income_mismatch` | Annualized income variance exceeding tolerance threshold |
| `GG-FAM-005` | `family_composition_difference` | Conflicting household headcount between application and ration card |
| `GG-FAM-006` | `relationship_inconsistency` | Same named household member assigned conflicting kinship roles |
| `GG-TMP-007` | `outdated_record` | Expired record or certificate exceeding staleness window |
| `GG-TMP-008` | `temporal_change` | Low-severity documented longitudinal transition |
| `GG-DOC-009` | `missing_required_info` | Missing mandatory statutory documents or required fields |
| `GG-ENT-010` | `possible_duplicate` | Cross-application identity overlap flagged without auto-merging |

## Synthetic Dataset & Evaluation

GovGraph ships with **54 completely fictional synthetic citizens** and **220+ fictional government records** across 5 service programs, including deliberately planted contradictions covering all 10 discrepancy types and legitimate temporal changes over time.

Run deterministic unit tests and evaluation benchmark checks:

```bash
npx --yes tsx --test lib/verification-engine.test.ts
```

## API Endpoints

- `POST /api/auth/session` — Officer credential sign-in (`scrypt`-verified) & signed Bearer token issuance
- `GET /api/dashboard` — Live operational KPIs, breakdowns, priority queue, and evaluation metrics
- `GET / POST /api/applications` — Search/filter cases and register new applications
- `GET / PATCH / POST /api/applications/[id]` — Case dossier detail, status transition, and re-verification
- `GET / POST /api/documents` — List documents, upload PDF/image/text, extract facts, and run verification
- `GET /api/graph/[applicationId]` — Property graph nodes and edges for React Flow
- `GET /api/discrepancies` — Filterable discrepancy analysis feed
- `POST /api/discrepancies/[id]/review` — Officer adjudication action with mandatory justification notes
- `POST /api/discrepancies/[id]/explain` — Advisory evidence-cited officer brief
- `GET / POST /api/rules` & `PATCH /api/rules/[id]` — Statutory verification rule management
- `GET /api/audit` — Filterable immutable audit trail
- `GET / PATCH / POST /api/settings` — Configuration, RBAC role updates, and dataset reset

## Running Locally & Docker Compose Deployment

### Next.js Full-Stack Runtime
```bash
npm install
npm run dev
```

### Full Multi-Service Stack (Next.js + Python FastAPI + PostgreSQL + Neo4j)
```bash
cp .env.example .env
docker compose up --build
```
- Web UI: `http://localhost:3000`
- FastAPI OpenAPI Docs: `http://localhost:8000/docs`
- Neo4j Browser: `http://localhost:7474`
- PostgreSQL: `localhost:5432`
