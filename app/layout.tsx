import type { Metadata } from 'next';
import { Toaster } from 'sonner';
import './globals.css';
import { AuthProvider } from '@/components/auth-provider';

export const metadata: Metadata = {
  title: 'GovGraph — Civic Record Consistency & Multi-Application Ledger',
  description:
    'Evidence-based government verification graph for detecting contradictions, outdated records, missing facts, and cross-application discrepancies across citizen dossiers.',
  openGraph: {
    title: 'GovGraph — Civic Record Consistency & Multi-Application Ledger',
    description:
      'Evidence-based government verification graph for detecting contradictions, outdated records, missing facts, and cross-application discrepancies across citizen dossiers.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'GovGraph — Civic Record Consistency & Multi-Application Ledger',
    description:
      'Evidence-based government verification graph for detecting contradictions, outdated records, missing facts, and cross-application discrepancies.',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&family=Newsreader:ital,opsz,wght@0,6..72,500..700;1,6..72,500..700&display=swap"
        />
      </head>
      <body
        className="min-h-screen bg-[#F5F3EE] text-[#161615] antialiased selection:bg-[#153B2F] selection:text-[#FCFBF8]"
        suppressHydrationWarning
      >
        <AuthProvider>
          {children}
          <Toaster position="bottom-right" richColors closeButton />
        </AuthProvider>
      </body>
    </html>
  );
}
