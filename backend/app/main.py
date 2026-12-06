"""
GovGraph FastAPI Reference Backend (PostgreSQL + Neo4j + PyMuPDF + RapidFuzz + Pydantic v2).
Deterministic cross-document consistency checking with evidence-backed verification graph.
"""

from __future__ import annotations

import os
import re
from datetime import date, datetime
from typing import Any, Literal, Optional

import fitz  # PyMuPDF
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from neo4j import GraphDatabase
from pydantic import BaseModel, Field
from rapidfuzz import fuzz

app = FastAPI(
    title="GovGraph Verification Engine API",
    version="1.0.0",
    description="Deterministic government record consistency engine backed by PostgreSQL and Neo4j.",
)

HONORIFICS = {"mr", "mrs", "ms", "miss", "dr", "shri", "smt", "kumari", "prof"}
ADDRESS_EXPANSIONS = {
    "rd": "road",
    "st": "street",
    "ave": "avenue",
    "blvd": "boulevard",
    "ln": "lane",
    "apt": "apartment",
    "blk": "block",
    "sec": "sector",
    "hno": "house",
}


class ExtractedFactSchema(BaseModel):
    field_name: str
    raw_value: str
    normalized_value: str
    page_number: int = Field(ge=1)
    confidence: float = Field(ge=0.0, le=1.0)
    issued_date: Optional[str] = None


class DocumentInputSchema(BaseModel):
    document_id: str
    file_name: str
    document_type: str
    issued_date: str
    expiry_date: Optional[str] = None
    raw_text: str = ""
    facts: list[ExtractedFactSchema]


class ConflictingEvidence(BaseModel):
    document_id: str
    document_name: str
    field_name: str
    raw_value: str
    normalized_value: str
    page_number: int
    issued_date: str


class DiscrepancyFinding(BaseModel):
    type: Literal[
        "name_variation",
        "dob_conflict",
        "address_inconsistency",
        "income_mismatch",
        "family_composition_difference",
        "relationship_inconsistency",
        "outdated_record",
        "temporal_change",
        "missing_required_info",
        "possible_duplicate",
    ]
    severity: Literal["critical", "high", "medium", "low"]
    rule_code: str
    confidence: float
    conflicting_values: list[ConflictingEvidence]
    explanation: str
    recommended_action: str


class VerifyCaseRequest(BaseModel):
    application_id: str
    case_number: str
    service_type: str
    documents: list[DocumentInputSchema]
    name_similarity_threshold: float = 0.85
    address_similarity_threshold: float = 0.72
    income_tolerance_pct: float = 15.0
    max_record_age_days: int = 365


def normalize_name(raw: str) -> str:
    cleaned = re.sub(r"[^a-z\s]", " ", raw.lower())
    tokens = [t for t in cleaned.split() if t and t not in HONORIFICS]
    return " ".join(tokens)


def normalize_address(raw: str) -> str:
    cleaned = re.sub(r"[^a-z0-9\s]", " ", raw.lower())
    tokens = [ADDRESS_EXPANSIONS.get(t, t) for t in cleaned.split() if t]
    return " ".join(tokens)


def parse_income(raw: str) -> Optional[float]:
    lower = raw.lower().replace(",", "")
    m = re.search(r"(\d+(?:\.\d+)?)", lower)
    if not m:
        return None
    val = float(m.group(1))
    if "monthly" in lower or "/mo" in lower or "per month" in lower:
        val *= 12.0
    return round(val, 2)


def sync_case_to_neo4j(req: VerifyCaseRequest, findings: list[DiscrepancyFinding]) -> bool:
    uri = os.getenv("NEO4J_URI")
    user = os.getenv("NEO4J_USER")
    password = os.getenv("NEO4J_PASSWORD")
    if not (uri and user and password):
        return False

    driver = GraphDatabase.driver(uri, auth=(user, password))
    try:
        with driver.session() as session:
            session.run(
                """
                MERGE (a:Applicant {applicationId: $app_id})
                SET a.caseNumber = $case_number, a.serviceType = $service_type
                """,
                app_id=req.application_id,
                case_number=req.case_number,
                service_type=req.service_type,
            )
            for doc in req.documents:
                session.run(
                    """
                    MATCH (a:Applicant {applicationId: $app_id})
                    MERGE (d:Document {documentId: $doc_id})
                    SET d.fileName = $file_name, d.documentType = $doc_type, d.issuedDate = $issued_date
                    MERGE (a)-[:SUBMITTED]->(d)
                    """,
                    app_id=req.application_id,
                    doc_id=doc.document_id,
                    file_name=doc.file_name,
                    doc_type=doc.document_type,
                    issued_date=doc.issued_date,
                )
            for idx, finding in enumerate(findings):
                session.run(
                    """
                    MATCH (a:Applicant {applicationId: $app_id})
                    MERGE (c:Conflict {conflictId: $conflict_id})
                    SET c.type = $ctype, c.severity = $severity, c.ruleCode = $rule_code, c.explanation = $explanation
                    MERGE (a)-[:HAS_CONFLICT]->(c)
                    """,
                    app_id=req.application_id,
                    conflict_id=f"{req.application_id}:{finding.type}:{idx}",
                    ctype=finding.type,
                    severity=finding.severity,
                    rule_code=finding.rule_code,
                    explanation=finding.explanation,
                )
        return True
    finally:
        driver.close()


@app.get("/health")
def health_check() -> dict[str, Any]:
    return {"status": "ok", "service": "govgraph-fastapi", "timestamp": datetime.utcnow().isoformat()}


@app.post("/api/v1/documents/extract-pdf")
async def extract_pdf(file: UploadFile = File(...), document_type: str = Form("application_form")):
    content = await file.read()
    if len(content) > 10 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="File exceeds 10 MB limit")

    pages: list[dict[str, Any]] = []
    if file.filename and file.filename.lower().endswith(".pdf"):
        doc = fitz.open(stream=content, filetype="pdf")
        for idx, page in enumerate(doc):
            pages.append({"page_number": idx + 1, "content": page.get_text("text")})
        doc.close()
    else:
        pages.append({"page_number": 1, "content": content.decode("utf-8", errors="ignore")})

    return {
        "file_name": file.filename,
        "document_type": document_type,
        "page_count": len(pages),
        "pages": pages,
    }


@app.post("/api/v1/verify", response_model=list[DiscrepancyFinding])
def verify_case_deterministic(req: VerifyCaseRequest) -> list[DiscrepancyFinding]:
    """Deterministic Python consistency rules using RapidFuzz without LLM fraud decisions."""
    findings: list[DiscrepancyFinding] = []
    today = date.today()

    # 1. Name variations (RapidFuzz token_sort_ratio)
    name_facts = [
        (d, f)
        for d in req.documents
        for f in d.facts
        if f.field_name == "full_name" and f.raw_value.strip()
    ]
    for i in range(len(name_facts)):
        for j in range(i + 1, len(name_facts)):
            d1, f1 = name_facts[i]
            d2, f2 = name_facts[j]
            sim = fuzz.token_sort_ratio(normalize_name(f1.raw_value), normalize_name(f2.raw_value)) / 100.0
            if sim < req.name_similarity_threshold:
                findings.append(
                    DiscrepancyFinding(
                        type="name_variation",
                        severity="high" if sim < 0.65 else "medium",
                        rule_code="GG-ID-001",
                        confidence=round(1.0 - sim * 0.25, 2),
                        conflicting_values=[
                            ConflictingEvidence(
                                document_id=d1.document_id,
                                document_name=d1.file_name,
                                field_name="full_name",
                                raw_value=f1.raw_value,
                                normalized_value=normalize_name(f1.raw_value),
                                page_number=f1.page_number,
                                issued_date=d1.issued_date,
                            ),
                            ConflictingEvidence(
                                document_id=d2.document_id,
                                document_name=d2.file_name,
                                field_name="full_name",
                                raw_value=f2.raw_value,
                                normalized_value=normalize_name(f2.raw_value),
                                page_number=f2.page_number,
                                issued_date=d2.issued_date,
                            ),
                        ],
                        explanation=f"Name similarity {int(sim * 100)}% is below threshold {int(req.name_similarity_threshold * 100)}%.",
                        recommended_action="Request legal name-change affidavit or gazette notice without merging identities.",
                    )
                )
                break

    # 2. DOB conflicts
    dob_map: dict[str, tuple[DocumentInputSchema, ExtractedFactSchema]] = {}
    for d in req.documents:
        for f in d.facts:
            if f.field_name == "date_of_birth" and f.normalized_value:
                dob_map.setdefault(f.normalized_value, (d, f))
    if len(dob_map) > 1:
        ev = [
            ConflictingEvidence(
                document_id=d.document_id,
                document_name=d.file_name,
                field_name="date_of_birth",
                raw_value=f.raw_value,
                normalized_value=f.normalized_value,
                page_number=f.page_number,
                issued_date=d.issued_date,
            )
            for d, f in dob_map.values()
        ]
        findings.append(
            DiscrepancyFinding(
                type="dob_conflict",
                severity="critical",
                rule_code="GG-ID-002",
                confidence=0.98,
                conflicting_values=ev,
                explanation="Conflicting immutable date-of-birth values detected across submitted documents.",
                recommended_action="Require primary civil birth registry extract before determination.",
            )
        )

    # 3. Income mismatch
    incomes = []
    for d in req.documents:
        for f in d.facts:
            if f.field_name == "annual_income":
                amt = parse_income(f.normalized_value or f.raw_value)
                if amt is not None:
                    incomes.append((d, f, amt))
    if len(incomes) >= 2:
        incomes.sort(key=lambda x: x[2])
        low_d, low_f, low_amt = incomes[0]
        hi_d, hi_f, hi_amt = incomes[-1]
        variance_pct = ((hi_amt - low_amt) / max(hi_amt, 1.0)) * 100.0
        if variance_pct > req.income_tolerance_pct:
            findings.append(
                DiscrepancyFinding(
                    type="income_mismatch",
                    severity="critical" if variance_pct >= 35 else "high",
                    rule_code="GG-FIN-004",
                    confidence=0.96,
                    conflicting_values=[
                        ConflictingEvidence(
                            document_id=low_d.document_id,
                            document_name=low_d.file_name,
                            field_name="annual_income",
                            raw_value=low_f.raw_value,
                            normalized_value=str(low_amt),
                            page_number=low_f.page_number,
                            issued_date=low_d.issued_date,
                        ),
                        ConflictingEvidence(
                            document_id=hi_d.document_id,
                            document_name=hi_d.file_name,
                            field_name="annual_income",
                            raw_value=hi_f.raw_value,
                            normalized_value=str(hi_amt),
                            page_number=hi_f.page_number,
                            issued_date=hi_d.issued_date,
                        ),
                    ],
                    explanation=f"Annual income variance of {variance_pct:.1f}% exceeds {req.income_tolerance_pct:.1f}% tolerance.",
                    recommended_action="Cross-check tax return and request applicant clarification.",
                )
            )

    # 4. Outdated records
    for d in req.documents:
        if d.document_type in {"identity_card", "birth_certificate"}:
            continue
        try:
            issued = date.fromisoformat(d.issued_date)
            age_days = (today - issued).days
            if age_days > req.max_record_age_days:
                findings.append(
                    DiscrepancyFinding(
                        type="outdated_record",
                        severity="medium",
                        rule_code="GG-TMP-007",
                        confidence=0.99,
                        conflicting_values=[
                            ConflictingEvidence(
                                document_id=d.document_id,
                                document_name=d.file_name,
                                field_name="issued_date",
                                raw_value=d.issued_date,
                                normalized_value=f"{age_days} days old",
                                page_number=1,
                                issued_date=d.issued_date,
                            )
                        ],
                        explanation=f"{d.file_name} is {age_days} days old, exceeding the {req.max_record_age_days}-day policy limit.",
                        recommended_action="Request freshly issued certificate from issuing authority.",
                    )
                )
                break
        except ValueError:
            continue

    sync_case_to_neo4j(req, findings)
    return findings
