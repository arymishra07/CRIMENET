'use client';

import React, { useState } from 'react';
import { useTranslations } from 'next-intl';
import { CircleDashed, FileArchive, Loader2, ShieldAlert, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useVerifyPackage, type PackageVerdict } from '../../api/export-verify';

const VERDICTS = {
  authentic: { icon: ShieldCheck, tone: 'text-verified', title: 'Unchanged since it was signed' },
  tampered: { icon: ShieldAlert, tone: 'text-destructive', title: 'This package does not match what was signed' },
  unsigned: { icon: CircleDashed, tone: 'text-foreground', title: 'Not signed, so it cannot be vouched for' },
} as const;

const FILE_STATUS = { match: 'Matches', altered: 'Altered', missing: 'Missing from the package' } as const;

const LEDGER = {
  matches: 'The ledger holds the same fingerprint.',
  differs: 'The ledger holds a different fingerprint.',
  not_anchored: 'This export was not anchored on the ledger.',
  unavailable: 'The ledger could not be reached, so it was not compared.',
} as const;

const SIGNATURE = {
  valid: 'The signature on the manifest is valid.',
  invalid: 'The signature on the manifest is not valid.',
  missing: 'The package carries no signature.',
} as const;

function Result({ result }: { result: PackageVerdict }) {
  const { icon: Icon, tone, title } = VERDICTS[result.verdict];
  return (
    <div className="space-y-3 border-t pt-4">
      <p role="status" className={`flex items-center gap-2 font-semibold ${tone}`}>
        <Icon className="w-5 h-5 shrink-0" /> {title}
      </p>
      <ul className="text-sm space-y-1">
        <li>{SIGNATURE[result.signature]}</li>
        <li>{result.issued ? 'This system has a record of issuing this export.' : 'This system has no record of this manifest.'}</li>
        {result.ledger ? <li>{LEDGER[result.ledger]}</li> : null}
      </ul>
      <ul className="text-xs font-mono space-y-0.5">
        {result.files.map((file, index) => (
          <li key={`${index}-${file.name}`} className={file.status === 'match' ? '' : 'text-destructive'}>
            {file.name}: {FILE_STATUS[file.status]}
          </li>
        ))}
        {result.unexpected.map((name, index) => (
          <li key={`${index}-${name}`} className="text-destructive">
            {name}: not listed in the manifest
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">The printed report (report.pdf) is not covered by the signature.</p>
    </div>
  );
}

export function ExportVerifier() {
  const tCommon = useTranslations('Common');
  const [file, setFile] = useState<File | null>(null);
  const verify = useVerifyPackage();

  return (
    <div className="max-w-xl space-y-4 rounded-xl border bg-card p-5 shadow-sm">
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (file) verify.mutate(file);
          }}
        >
          <div className="space-y-2">
            <label htmlFor="export-package" className="flex items-center gap-2 text-sm font-medium">
              <FileArchive className="size-4 text-primary" aria-hidden="true" /> Export package (.zip)
            </label>
            <Input
              id="export-package"
              type="file"
              accept=".zip"
              onChange={(event) => {
                setFile(event.target.files?.[0] ?? null);
                verify.reset();
              }}
            />
          </div>
          <Button type="submit" className="w-full gap-2" disabled={!file || verify.isPending}>
            {verify.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
            {tCommon('verify')}
          </Button>
        </form>
        {verify.isError ? <p role="alert" className="text-sm text-destructive">{verify.error.message}</p> : null}
        {verify.data ? <Result result={verify.data} /> : null}
    </div>
  );
}
