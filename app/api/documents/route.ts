import { NextRequest, NextResponse } from 'next/server';
import { authenticateRequest, hasRole } from '@/lib/auth';
import {
  addDocumentAndVerify,
  getDatabase,
} from '@/lib/store';
import { extractStructuredDocument } from '@/lib/gemini-extractor';
import { DocumentType } from '@/lib/types';

const ALLOWED_DOC_TYPES = new Set<DocumentType>([
  'identity_card',
  'income_certificate',
  'residence_proof',
  'ration_card',
  'application_form',
  'birth_certificate',
  'tax_return',
  'utility_bill',
]);

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB

export async function GET(req: NextRequest) {
  const user = authenticateRequest(req);
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const db = getDatabase();
  const { searchParams } = new URL(req.url);
  const applicationId = searchParams.get('applicationId');
  const documentType = searchParams.get('documentType');

  let docs = db.documents;
  if (applicationId && applicationId !== 'all') {
    docs = docs.filter((d) => d.applicationId === applicationId);
  }
  if (documentType && documentType !== 'all') {
    docs = docs.filter((d) => d.documentType === documentType);
  }

  const appMap = new Map(db.applications.map((a) => [a.id, a]));
  const enriched = docs.map((d) => ({
    ...d,
    caseNumber: appMap.get(d.applicationId)?.caseNumber ?? 'Unknown',
    applicantName: appMap.get(d.applicationId)?.applicantName ?? 'Unknown',
  }));

  return NextResponse.json({
    documents: enriched,
    totalCount: enriched.length,
  });
}

export async function POST(req: NextRequest) {
  const user = authenticateRequest(req);
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!hasRole(user, ['admin', 'senior_officer', 'officer'])) {
    return NextResponse.json(
      { error: 'Forbidden: Auditors cannot upload documents' },
      { status: 403 }
    );
  }

  try {
    const contentType = req.headers.get('content-type') ?? '';
    const db = getDatabase();

    if (contentType.includes('multipart/form-data')) {
      const formData = await req.formData();
      const applicationId = String(formData.get('applicationId') ?? '').trim();
      const explicitTypeRaw = String(formData.get('documentType') ?? '').trim();
      const explicitDocType = ALLOWED_DOC_TYPES.has(explicitTypeRaw as DocumentType)
        ? (explicitTypeRaw as DocumentType)
        : undefined;
      const file = formData.get('file');
      const pastedText = String(formData.get('pastedText') ?? '').trim();

      const app = db.applications.find((a) => a.id === applicationId);
      if (!app) {
        return NextResponse.json({ error: 'Valid applicationId is required' }, { status: 400 });
      }

      if (file instanceof File && file.size > 0) {
        if (file.size > MAX_UPLOAD_BYTES) {
          return NextResponse.json(
            { error: 'File exceeds 10 MB upload limit' },
            { status: 400 }
          );
        }

        const safeFileName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 140);
        const bytes = Buffer.from(await file.arrayBuffer());
        const isPlainText =
          file.type.startsWith('text/') ||
          safeFileName.toLowerCase().endsWith('.txt') ||
          safeFileName.toLowerCase().endsWith('.csv');

        const extracted = await extractStructuredDocument({
          fileName: safeFileName,
          mimeType: file.type || 'application/octet-stream',
          base64Data: isPlainText ? undefined : bytes.toString('base64'),
          plainText: isPlainText ? bytes.toString('utf8') : pastedText || undefined,
          explicitDocType,
        });

        const result = addDocumentAndVerify(
          applicationId,
          {
            fileName: safeFileName,
            mimeType: file.type || 'application/octet-stream',
            fileSize: file.size,
          },
          extracted,
          user
        );

        return NextResponse.json(result, { status: 201 });
      }

      if (pastedText.length >= 20) {
        const docName = `${app.caseNumber}_${(explicitDocType ?? 'uploaded_record').toUpperCase()}_${Date.now().toString(36)}.txt`;
        const extracted = await extractStructuredDocument({
          fileName: docName,
          mimeType: 'text/plain',
          plainText: pastedText,
          explicitDocType,
        });

        const result = addDocumentAndVerify(
          applicationId,
          {
            fileName: docName,
            mimeType: 'text/plain',
            fileSize: Buffer.byteLength(pastedText, 'utf8'),
          },
          extracted,
          user
        );

        return NextResponse.json(result, { status: 201 });
      }

      return NextResponse.json(
        { error: 'Please attach a PDF/image/text document or enter structured record text' },
        { status: 400 }
      );
    }

    // JSON payload mode (structured text submission)
    const body = (await req.json()) as {
      applicationId?: string;
      fileName?: string;
      documentType?: DocumentType;
      rawText?: string;
    };

    const app = db.applications.find((a) => a.id === body.applicationId);
    if (!app) {
      return NextResponse.json({ error: 'Valid applicationId is required' }, { status: 400 });
    }

    const docType: DocumentType =
      body.documentType && ALLOWED_DOC_TYPES.has(body.documentType)
        ? body.documentType
        : 'income_certificate';

    const text = (body.rawText ?? '').trim();

    if (text.length < 15) {
      return NextResponse.json({ error: 'Document content is too short' }, { status: 400 });
    }

    const fileName = (
      body.fileName?.trim() ||
      `${app.caseNumber}_${docType}.pdf`
    ).replace(/[^a-zA-Z0-9._-]/g, '_');

    const extracted = await extractStructuredDocument({
      fileName,
      mimeType: 'application/pdf',
      plainText: text,
      explicitDocType: docType,
    });

    const result = addDocumentAndVerify(
      app.id,
      {
        fileName,
        mimeType: 'application/pdf',
        fileSize: Buffer.byteLength(text, 'utf8') * 12,
      },
      extracted,
      user
    );

    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    console.error('Document upload error:', error);
    return NextResponse.json({ error: 'Failed to process document' }, { status: 500 });
  }
}
