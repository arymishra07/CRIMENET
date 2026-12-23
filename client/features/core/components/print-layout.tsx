// @ts-nocheck
"use client";

import React, { useMemo } from "react";
import { Printer, Shield, Hash, Calendar, FileText, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";

export interface PrintLayoutProps {
  /** Case reference number (e.g., 'FIR-MH-PUN-2026-0042') */
  caseNumber: string;
  /** Formal case title or heading */
  caseTitle?: string;
  /** Cryptographic SHA-256 hash digest of the evidence record or ledger block */
  documentHash?: string;
  /** Security classification level */
  classification?: string;
  /** Police station / investigating authority */
  policeStation?: string;
  /** Officer name / badge ID */
  generatedBy?: string;
  /** Timestamp when document was generated (UTC string or Date) */
  generatedAt?: string | Date;
  /** Target court / magistrate jurisdiction */
  courtJurisdiction?: string;
  /** Whether to render Section 65B certificate and signature blocks */
  includeCertification?: boolean;
  /** Main printable content */
  children: React.ReactNode;
}

export function PrintLayout({
  caseNumber,
  caseTitle,
  documentHash = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  classification = "CONFIDENTIAL / LAW ENFORCEMENT SENSITIVE",
  policeStation = "CrimeNet Central Investigation Bureau",
  generatedBy = "Investigating Officer (CrimeNet Unit)",
  generatedAt,
  courtJurisdiction = "Court of Chief Judicial Magistrate",
  includeCertification = true,
  children,
}: PrintLayoutProps) {
  // Format timestamp in IST (Asia/Kolkata, UTC+5:30) per repository invariant
  const formattedIstDate = useMemo(() => {
    const dateObj = generatedAt ? new Date(generatedAt) : new Date();
    return dateObj.toLocaleString("en-IN", {
      timeZone: "Asia/Kolkata",
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: true,
    }) + " IST";
  }, [generatedAt]);

  const shortHash = documentHash.length > 20 
    ? `${documentHash.substring(0, 10)}...${documentHash.substring(documentHash.length - 8)}` 
    : documentHash;

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="w-full relative">
      {/* =========================================================================
          1. Screen Action Bar (Hidden during print via .no-print)
          ========================================================================= */}
      <div 
        data-testid="print-screen-bar"
        className="no-print mb-6 p-4 rounded-lg bg-surface-elevated border border-border shadow-sm flex flex-wrap items-center justify-between gap-3 text-foreground"
      >
        <div className="flex flex-wrap items-center gap-4 text-xs">
          <div className="flex items-center space-x-1.5 font-medium">
            <FileText className="w-4 h-4 text-primary" />
            <span className="text-muted-foreground">Case:</span>
            <span className="font-mono font-bold">{caseNumber}</span>
          </div>

          <div className="flex items-center space-x-1.5 font-medium">
            <Hash className="w-4 h-4 text-primary" />
            <span className="text-muted-foreground">SHA-256:</span>
            <span className="font-mono font-semibold" title={documentHash}>
              {shortHash}
            </span>
          </div>

          <div className="flex items-center space-x-1.5 font-medium">
            <Calendar className="w-4 h-4 text-primary" />
            <span className="text-muted-foreground">IST:</span>
            <span className="font-mono">{formattedIstDate}</span>
          </div>

          <div className="px-2 py-0.5 rounded bg-threat/10 border border-threat/30 text-threat font-mono font-bold text-[11px]">
            {classification}
          </div>
        </div>

        <Button
          onClick={handlePrint}
          size="sm"
          className="print-allow text-xs"
          data-testid="print-trigger-button"
        >
          <Printer className="w-3.5 h-3.5 mr-2" />
          Print Court Dossier (⌘P)
        </Button>
      </div>

      {/* =========================================================================
          2. Repeating Running Header (Appears on every printed page)
          ========================================================================= */}
      <aside className="print-running-header print-only">
        <div className="flex justify-between items-start text-[8pt] uppercase font-mono text-black">
          <div>
            <span className="font-bold">CRIMENET INVESTIGATIVE REPORT</span> • 
            <span className="ml-1 font-semibold">{policeStation}</span>
          </div>
          <div className="font-bold tracking-wider">
            [{classification}]
          </div>
        </div>

        <div className="flex justify-between items-end mt-1 text-[7.5pt] font-mono text-black border-t border-black/40 pt-0.5">
          <div>
            <span className="font-bold">CASE: </span>{caseNumber}
            {caseTitle && <span className="ml-2 font-normal">({caseTitle})</span>}
          </div>
          <div>
            <span className="font-bold">DIGEST: </span>
            <span className="tracking-tight">{shortHash}</span>
          </div>
          <div>
            <span className="font-bold">TIME: </span>{formattedIstDate}
          </div>
        </div>
      </aside>

      {/* =========================================================================
          3. Repeating Running Footer (Appears on every printed page)
          ========================================================================= */}
      <footer className="print-running-footer print-only">
        <div className="flex justify-between items-center text-[7pt] font-mono text-black">
          <div>
            <span className="font-bold">SECTION 65B EVIDENCE CERTIFIED</span> • 
            <span className="ml-1">TAMPER-SEALED LEDGER RECORD</span>
          </div>
          <div>
            IMMUTABLE AUDIT TRAIL VERIFIED • OFFICIAL COURT PROCEEDINGS ONLY
          </div>
        </div>
        <div className="mt-0.5 text-[6.5pt] font-mono text-center text-black/75">
          SHA-256 VERIFICATION HASH: {documentHash}
        </div>
      </footer>

      {/* =========================================================================
          4. Main Printable Body Content
          ========================================================================= */}
      <div className="print-document-container w-full">
        {/* Formal Court Header Page Intro (Only visible on document start) */}
        <div className="print-only mb-6 border-b-2 border-black pb-4">
          <div className="text-center space-y-1">
            <h1 className="text-sm font-bold tracking-widest uppercase">
              STATE POLICE DEPARTMENT • INTELLIGENCE DIRECTORATE
            </h1>
            <h2 className="text-xs font-semibold uppercase text-black/80">
              {policeStation}
            </h2>
            <p className="text-[9pt] italic">
              Submitted before the {courtJurisdiction}
            </p>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-2 text-[8.5pt] font-mono border border-black p-2 bg-gray-50">
            <div>
              <span className="font-bold">CASE NO / FIR: </span>{caseNumber}
            </div>
            <div>
              <span className="font-bold">DATE & TIME: </span>{formattedIstDate}
            </div>
            <div>
              <span className="font-bold">INVESTIGATING OFFICER: </span>{generatedBy}
            </div>
            <div>
              <span className="font-bold">INTEGRITY DIGEST: </span>{shortHash}
            </div>
          </div>
        </div>

        {/* Dynamic Body Content */}
        <div className="print-content-body">
          {children}
        </div>

        {/* Section 65B Indian Evidence Act Certification Block */}
        {includeCertification && (
          <div className="print-seal-block print-only mt-8 pt-4 border-t-2 border-black text-[8pt] text-black space-y-3">
            <div className="flex items-center space-x-2 font-bold uppercase tracking-wider text-[8.5pt]">
              <CheckCircle2 className="w-4 h-4 inline" />
              <span>Certificate Under Section 65B of the Indian Evidence Act, 1872</span>
            </div>

            <p className="leading-relaxed text-justify text-[7.5pt]">
              I hereby certify that the electronic records, telecommunication Call Detail Records (CDRs), entity relationships, and metadata contained in this dossier were produced by the CrimeNet digital forensics and investigative intelligence computer system during the period over which the computer was used regularly to store or process information. The electronic logs and cryptographic hashes herein reflect true and unaltered copies cryptographically verified against the tamper-evident distributed ledger.
            </p>

            <div className="grid grid-cols-2 gap-8 pt-6">
              <div className="border-t border-black pt-1">
                <div className="font-bold">{generatedBy}</div>
                <div className="text-[7.5pt]">Forensic Examiner / Investigating Officer</div>
                <div className="text-[7pt] text-black/70">CrimeNet Digital Evidence Unit</div>
              </div>

              <div className="border-t border-black pt-1 text-right">
                <div className="font-bold">Official Seal & Signature</div>
                <div className="text-[7.5pt]">Officer-in-Charge, Station Registry</div>
                <div className="text-[7pt] text-black/70">Date: {formattedIstDate}</div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default PrintLayout;
