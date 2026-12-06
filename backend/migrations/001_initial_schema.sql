-- GovGraph Primary PostgreSQL Schema Migration (001_initial_schema.sql)

CREATE TABLE IF NOT EXISTS users (
    id VARCHAR(64) PRIMARY KEY,
    email VARCHAR(255) NOT NULL UNIQUE,
    name VARCHAR(160) NOT NULL,
    department VARCHAR(160) NOT NULL,
    badge_id VARCHAR(64) NOT NULL UNIQUE,
    role VARCHAR(32) NOT NULL CHECK (role IN ('admin', 'senior_officer', 'officer', 'auditor')),
    active BOOLEAN NOT NULL DEFAULT TRUE,
    password_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS applications (
    id VARCHAR(64) PRIMARY KEY,
    case_number VARCHAR(64) NOT NULL UNIQUE,
    applicant_name VARCHAR(160) NOT NULL,
    normalized_name VARCHAR(160) NOT NULL,
    national_id_masked VARCHAR(32) NOT NULL,
    national_id_hash VARCHAR(64) NOT NULL,
    date_of_birth DATE NOT NULL,
    primary_address TEXT NOT NULL,
    declared_annual_income NUMERIC(12, 2) NOT NULL,
    declared_household_size INTEGER NOT NULL,
    service_type VARCHAR(48) NOT NULL,
    district VARCHAR(120) NOT NULL,
    status VARCHAR(48) NOT NULL DEFAULT 'pending_review',
    assigned_officer_id VARCHAR(64) REFERENCES users(id),
    submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_applications_nid_hash ON applications(national_id_hash);
CREATE INDEX IF NOT EXISTS idx_applications_status ON applications(status);
CREATE INDEX IF NOT EXISTS idx_applications_service ON applications(service_type);

CREATE TABLE IF NOT EXISTS documents (
    id VARCHAR(64) PRIMARY KEY,
    application_id VARCHAR(64) NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
    file_name VARCHAR(255) NOT NULL,
    mime_type VARCHAR(128) NOT NULL,
    file_size BIGINT NOT NULL,
    document_type VARCHAR(48) NOT NULL,
    classification_confidence NUMERIC(4, 3) NOT NULL,
    processing_status VARCHAR(32) NOT NULL DEFAULT 'extracted',
    page_count INTEGER NOT NULL DEFAULT 1,
    issued_date DATE NOT NULL,
    expiry_date DATE,
    issuing_authority VARCHAR(160) NOT NULL,
    raw_text TEXT NOT NULL,
    ocr_engine VARCHAR(128) NOT NULL,
    uploaded_by VARCHAR(160) NOT NULL,
    uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_documents_application ON documents(application_id);

CREATE TABLE IF NOT EXISTS extracted_facts (
    id VARCHAR(64) PRIMARY KEY,
    document_id VARCHAR(64) NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    application_id VARCHAR(64) NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
    field_name VARCHAR(64) NOT NULL,
    raw_value TEXT NOT NULL,
    normalized_value TEXT NOT NULL,
    page_number INTEGER NOT NULL DEFAULT 1,
    confidence NUMERIC(4, 3) NOT NULL,
    extraction_method VARCHAR(64) NOT NULL,
    bounding_snippet TEXT,
    issued_date DATE
);

CREATE INDEX IF NOT EXISTS idx_facts_application_field ON extracted_facts(application_id, field_name);

CREATE TABLE IF NOT EXISTS verification_rules (
    id VARCHAR(64) PRIMARY KEY,
    code VARCHAR(32) NOT NULL UNIQUE,
    name VARCHAR(160) NOT NULL,
    service_types JSONB NOT NULL,
    discrepancy_type VARCHAR(64) NOT NULL,
    severity VARCHAR(16) NOT NULL CHECK (severity IN ('critical', 'high', 'medium', 'low')),
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    threshold NUMERIC(10, 4) NOT NULL,
    max_age_days INTEGER,
    description TEXT NOT NULL,
    legal_reference VARCHAR(200) NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_by VARCHAR(160) NOT NULL
);

CREATE TABLE IF NOT EXISTS discrepancies (
    id VARCHAR(96) PRIMARY KEY,
    application_id VARCHAR(64) NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
    type VARCHAR(64) NOT NULL,
    severity VARCHAR(16) NOT NULL CHECK (severity IN ('critical', 'high', 'medium', 'low')),
    status VARCHAR(32) NOT NULL DEFAULT 'open',
    confidence NUMERIC(4, 3) NOT NULL,
    rule_id VARCHAR(64) REFERENCES verification_rules(id),
    rule_code VARCHAR(32) NOT NULL,
    rule_name VARCHAR(160) NOT NULL,
    conflicting_values JSONB NOT NULL,
    explanation TEXT NOT NULL,
    ai_summary TEXT,
    recommended_action TEXT NOT NULL,
    resolved_by VARCHAR(64) REFERENCES users(id),
    resolved_at TIMESTAMPTZ,
    resolution_notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_discrepancies_app_status ON discrepancies(application_id, status);

CREATE TABLE IF NOT EXISTS audit_logs (
    id VARCHAR(64) PRIMARY KEY,
    timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    actor_id VARCHAR(64) NOT NULL,
    actor_name VARCHAR(160) NOT NULL,
    actor_role VARCHAR(32) NOT NULL,
    action VARCHAR(64) NOT NULL,
    entity_type VARCHAR(32) NOT NULL,
    entity_id VARCHAR(96) NOT NULL,
    application_id VARCHAR(64),
    case_number VARCHAR(64),
    details TEXT NOT NULL,
    metadata JSONB
);

CREATE INDEX IF NOT EXISTS idx_audit_timestamp ON audit_logs(timestamp DESC);
