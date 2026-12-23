import type { SignatureCheck } from '../../api/file';

type Signature = NonNullable<SignatureCheck['report']>['signatures'][number];

const clock = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
const count = new Intl.NumberFormat('en-IN');
/** Indian time. A time that came without a zone is shown as it was written. */
const at = (iso: string) => (/([+-]\d\d:\d\d|Z)$/.test(iso) ? clock.format(new Date(iso)) : `${iso.replace('T', ' ')} (no time zone given)`);

const SIGNED_PART: Record<Signature['bytes'], string> = {
  INTACT: 'Unchanged since it was signed.',
  CHANGED: 'CHANGED since it was signed.',
  INVALID: 'The signature does not fit its certificate, so it proves nothing.',
  WEAK_METHOD: 'It matches, but by an old method that can be forged, so this proves little.',
  NOT_CHECKED: 'Not checked.',
};
const ISSUER: Record<Signature['trust']['state'], string> = {
  TRUSTED: 'On this server\u2019s list of approved issuers',
  NO_TRUST_DATA: 'Not trusted: this server has no list of approved issuers.',
  UNKNOWN_ISSUER: 'Not trusted: the issuer is not on this server\u2019s list of approved issuers.',
  EXPIRED: 'Not confirmed: the certificate has expired, and no approved timestamp shows it was used before that.',
  NOT_FOR_SIGNING: 'Not trusted: the certificate was not made for signing documents.',
  WEAK_METHOD: 'Not trusted: the signature or its certificate uses an old method that can be forged.',
  CHAIN_BROKEN: 'Not trusted: the certificate does not lead correctly to an approved issuer.',
  NOT_CHECKED: 'Not checked.',
};
const REVOCATION: Record<Signature['revocation']['state'], string> = {
  NOT_REVOKED: 'No, by the lists in the file or on this server.',
  REVOKED: 'YES, the issuer cancelled it',
  REVOKED_LATER: 'Not when it was signed. The issuer cancelled it later,',
  NO_INFORMATION: 'Not known. The file and this server hold no list of cancelled certificates.',
  NOT_USABLE: 'Not known. The lists at hand are out of date or do not cover every certificate.',
  NOT_CHECKED: 'Not checked, because the issuer is not confirmed.',
};
const PERMITTED = {
  CHECKING_DATA: 'only a timestamp or data for checking signatures was added.',
  FORM_OR_SIGNATURE: 'a form field was filled in or another signature was added.',
};
const PROBLEMS = {
  UNSUPPORTED: 'This signature is of a kind this check does not know. Nothing is known about it.',
  UNREADABLE: 'This signature is damaged and could not be read. Nothing is known about it.',
};
const WARNINGS = ['CHANGED', 'INVALID', 'REVOKED', 'NOT_PERMITTED', 'PART_OF_FILE', 'UNCLEAR'];

function covers({ coverage }: Signature): string {
  switch (coverage?.state) {
    case 'WHOLE_FILE': return 'The whole file.';
    case 'WHOLE_REVISION': return `The file as it was when signed. ${count.format(coverage.bytesAfter)} bytes were added later.`;
    case 'PART_OF_FILE': return `Only a part of the file. The last ${count.format(coverage.bytesAfter)} bytes are not covered.`;
    default: return 'Not clear. The signature does not say correctly which part of the file it covers.';
  }
}

function laterChanges({ changes }: Signature): string {
  switch (changes.state) {
    case 'NONE': return 'None. Nothing was added after signing.';
    case 'PERMITTED': return `Allowed ones only: ${changes.kind ? PERMITTED[changes.kind] : 'the signer left room for them.'}`;
    case 'NOT_PERMITTED': return 'The file was changed after signing in a way a signed file does not allow, or that this check does not know, such as a comment. The pages may show something the signer did not sign.';
    default: return 'Not known, because the signature does not cover a complete file.';
  }
}

function signedWhen({ time }: Signature): string {
  if (!time) return 'Not known.';
  const claimed = time.claimed ? `${at(time.claimed)}, by the clock of the signer\u2019s computer. ` : '';
  const seen = time.timestampAt ? at(time.timestampAt) : '';
  switch (time.timestamp) {
    case 'TRUSTED': return `${claimed}An approved timestamp service saw the ${time.claimed ? 'signature' : 'file'} on ${seen}.`;
    case 'NOT_TRUSTED': return `${claimed}A timestamp says ${seen}, but its service is not confirmed.`;
    case 'BROKEN': return `${claimed}The timestamp is broken and proves nothing.`;
    default: return `${claimed || 'Not stated. '}No timestamp backs this.`;
  }
}

function Answers({ signature }: { signature: Signature }) {
  const { signer, trust, revocation } = signature;
  const rows: Array<[question: string, answer: string, state?: string]> = [
    ['Name in the certificate', [signer?.name, signer?.organisation].filter(Boolean).join(', ') || 'Not stated.'],
    ['Allowed to sign?', 'Not known. Software cannot tell whether this person was allowed to sign.'],
    ['What it covers', covers(signature), signature.coverage?.state],
    ['Signed part', SIGNED_PART[signature.bytes], signature.bytes],
    ['Later changes', laterChanges(signature), signature.changes.state],
    ['Issued by', signer?.issuer ?? 'Not stated.'],
    ['Issuer', trust.anchor ? `${ISSUER[trust.state]}: ${trust.anchor}.` : ISSUER[trust.state]],
    ['Cancelled certificate?', revocation.revokedAt ? `${REVOCATION[revocation.state]} on ${at(revocation.revokedAt)}.` : REVOCATION[revocation.state], revocation.state],
    ['When', signedWhen(signature)],
  ];
  return (
    <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
      {rows.map(([question, answer, state]) => (
        <div key={question} className="contents">
          <dt className="text-muted-foreground">{question}</dt>
          <dd className={state && WARNINGS.includes(state) ? 'break-words text-destructive' : 'break-words'}>{answer}</dd>
        </div>
      ))}
    </dl>
  );
}

/** What the signatures in a PDF show, one question at a time. There is no overall verdict on purpose. */
export function SignatureFacts({ check }: { check: SignatureCheck }) {
  const { report } = check;
  if (check.state === 'NOT_CHECKED') return <p className="text-sm text-muted-foreground">The signatures of this PDF have not been checked yet. They are checked when the file is read.</p>;
  if (check.state === 'RUNNING') return <p role="status" className="text-sm">The signatures are being checked...</p>;
  if (!report) {
    return (
      <div className="text-sm">
        <p className="text-destructive">The signatures could not be checked. It is not known whether this PDF is signed.</p>
        {check.error && <p className="text-xs text-muted-foreground">{check.error}</p>}
      </div>
    );
  }
  return (
    <div className="space-y-3">
      {report.signatures.length === 0 && !report.looseSignatureData && <p className="text-sm">This PDF has no digital signature.</p>}
      {report.looseSignatureData && (
        <p className="rounded-md border border-attention p-3 text-sm">
          The file holds signature data that no signature field leads to. It was not checked. A signature may have been removed.
        </p>
      )}
      {report.signatures.map((signature, index) => (
        <div key={index} className="space-y-2 rounded-md border p-3">
          <h4 className="text-sm font-medium break-all">
            {signature.kind === 'TIMESTAMP' ? 'Timestamp over the file' : 'Signature'} {index + 1} of {report.signatures.length}
            {signature.field && <span className="font-normal text-muted-foreground"> ({signature.field})</span>}
          </h4>
          {signature.problem ? <p className="text-sm text-destructive">{PROBLEMS[signature.problem]}</p> : <Answers signature={signature} />}
        </div>
      ))}
      <p className="text-xs text-muted-foreground">
        {report.signatures.length > 0 && 'A signature shows that a file was not changed since signing. It does not show that what the file says is true. '}
        Checked {check.checkedAt && at(check.checkedAt)} on the stored original with {report.tool} {report.toolVersion}, without asking any outside service.
        {' '}Approved issuer certificates on this server: {report.trustData.certificates}.
      </p>
    </div>
  );
}
