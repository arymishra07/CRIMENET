Trust data for the signature check of PDFs.

Put here only certificates of issuers that your agency has approved, obtained from the issuer itself and compared
with its published fingerprint. Never take one out of a PDF that is being checked.

  .pem .crt .cer .der   certificates of approved issuers, also of timestamp services
  .crl                  their revocation lists, if you have them

With an empty folder every signature is shown as "not trusted: no trust data". A file here that cannot be read stops
the check. Nothing is fetched from the internet. New files are used at the next check; earlier results stay as they are.

SIGNATURE_TRUST_FOLDER in .env names another folder.
