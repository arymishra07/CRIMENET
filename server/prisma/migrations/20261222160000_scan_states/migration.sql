-- The virus-scan state of a stored file. Nothing wrote this column before; empty means "never scanned".
ALTER TABLE "evidence_file" ADD CONSTRAINT "evidence_file_scan_status_known"
  CHECK ("scanStatus" IN ('PENDING_SCAN', 'CLEAN', 'QUARANTINED', 'SCAN_UNAVAILABLE', 'ERROR'));
