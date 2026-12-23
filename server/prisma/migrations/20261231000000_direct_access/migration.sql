-- Who changed a stored file or a row without going through the application. All new; nothing existing is altered but one empty column.

-- AlterTable
ALTER TABLE "evidence_file" ADD COLUMN     "changedOutsideAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "direct_account" (
    "id" TEXT NOT NULL,
    "store" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),
    CONSTRAINT "direct_account_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "direct_row_change" (
    "seq" BIGINT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,
    "txid" BIGINT NOT NULL,
    "kind" TEXT NOT NULL,
    "account" TEXT NOT NULL,
    "actingAs" TEXT NOT NULL,
    "program" TEXT,
    "address" TEXT,
    "tableName" TEXT NOT NULL,
    "rowId" TEXT,
    "caseId" TEXT,
    "operation" TEXT NOT NULL,
    "columns" TEXT[],
    "fixedColumn" BOOLEAN NOT NULL DEFAULT false,
    "oldPrint" TEXT,
    "newPrint" TEXT,
    CONSTRAINT "direct_row_change_pkey" PRIMARY KEY ("seq")
);

-- CreateTable
CREATE TABLE "direct_record" (
    "seq" BIGINT NOT NULL,
    "source" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,
    "account" TEXT,
    "address" TEXT,
    "program" TEXT,
    "target" TEXT,
    "result" TEXT,
    "detail" JSONB NOT NULL,
    "sourceRef" TEXT,
    "recordedAt" TIMESTAMP(3) NOT NULL,
    "prevHash" TEXT NOT NULL,
    "entryHash" TEXT NOT NULL,
    CONSTRAINT "direct_record_pkey" PRIMARY KEY ("seq")
);

-- CreateTable
CREATE TABLE "stored_file_check" (
    "evidenceFileId" TEXT NOT NULL,
    "result" TEXT NOT NULL,
    "checkedAt" TIMESTAMP(3) NOT NULL,
    "lastGoodAt" TIMESTAMP(3),
    "storeChangedAt" TIMESTAMP(3),
    "sizeBytes" BIGINT,
    "rowPrint" TEXT,
    CONSTRAINT "stored_file_check_pkey" PRIMARY KEY ("evidenceFileId")
);

-- CreateTable
CREATE TABLE "outside_change" (
    "id" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "evidenceFileId" TEXT,
    "caseId" TEXT,
    "windowFrom" TIMESTAMP(3),
    "windowTo" TIMESTAMP(3) NOT NULL,
    "found" JSONB NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'OPEN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "adminId" TEXT,
    "adminAt" TIMESTAMP(3),
    "adminNote" TEXT,
    "officerId" TEXT,
    "officerAt" TIMESTAMP(3),
    "officerNote" TEXT,
    "closedAt" TIMESTAMP(3),
    CONSTRAINT "outside_change_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "direct_watch" (
    "id" INTEGER NOT NULL,
    "judgedSeq" BIGINT NOT NULL DEFAULT 0,
    "listAfter" TEXT,
    CONSTRAINT "direct_watch_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "direct_account_store_name_key" ON "direct_account"("store", "name");

-- CreateIndex
CREATE INDEX "direct_row_change_tableName_rowId_idx" ON "direct_row_change"("tableName", "rowId");

-- CreateIndex
CREATE UNIQUE INDEX "direct_record_sourceRef_key" ON "direct_record"("sourceRef");

-- CreateIndex
CREATE INDEX "direct_record_kind_at_idx" ON "direct_record"("kind", "at");

-- CreateIndex
CREATE INDEX "direct_record_target_at_idx" ON "direct_record"("target", "at");

-- CreateIndex
CREATE INDEX "stored_file_check_checkedAt_idx" ON "stored_file_check"("checkedAt");

-- CreateIndex
CREATE INDEX "outside_change_state_createdAt_idx" ON "outside_change"("state", "createdAt");

-- CreateIndex
CREATE INDEX "outside_change_evidenceFileId_idx" ON "outside_change"("evidenceFileId");

-- AddForeignKey
ALTER TABLE "stored_file_check" ADD CONSTRAINT "stored_file_check_evidenceFileId_fkey" FOREIGN KEY ("evidenceFileId") REFERENCES "evidence_file"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outside_change" ADD CONSTRAINT "outside_change_evidenceFileId_fkey" FOREIGN KEY ("evidenceFileId") REFERENCES "evidence_file"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Below: written by hand.
CREATE UNIQUE INDEX "outside_change_one_open" ON "outside_change"("subject") WHERE "state" = 'OPEN';
ALTER TABLE "outside_change" ADD CONSTRAINT "outside_change_state" CHECK ("state" IN ('OPEN', 'CLOSED'));
ALTER TABLE "outside_change" ADD CONSTRAINT "outside_change_two_looked"
  CHECK ("state" = 'OPEN' OR ("adminId" IS NOT NULL AND "officerId" IS NOT NULL AND "adminId" <> "officerId" AND "closedAt" IS NOT NULL));
ALTER TABLE "stored_file_check" ADD CONSTRAINT "stored_file_check_result" CHECK ("result" IN ('MATCH', 'MISMATCH', 'MISSING', 'ERROR'));
ALTER TABLE "direct_account" ADD CONSTRAINT "direct_account_store" CHECK ("store" IN ('DATABASE', 'FILES'));
ALTER TABLE "direct_account" ADD CONSTRAINT "direct_account_kind"
  CHECK ("kind" IN ('APPLICATION', 'DOCUMENTS', 'BACKUP', 'RECORDER', 'MIGRATION', 'ROOT', 'PERSON'));
INSERT INTO "direct_watch" ("id") VALUES (1);

-- Which tables are watched, and which of their columns the application itself never changes ('*': all of them).
CREATE FUNCTION direct_watch_list() RETURNS TABLE ("name" text, "fixed" text, "keys" text) LANGUAGE sql IMMUTABLE AS $$
  VALUES
    ('evidence_file', 'id,caseId,originalFileName,declaredMimeType,detectedMimeType,sizeBytes,sha256Hash,sha512Hash,storageKey,origin,uploadedById,uploadedAt', 'id'),
    ('evidence_version', '*', 'id'),
    ('evidence_artifact', '*', 'id'),
    ('evidence_stage_log', 'id,evidenceFileId,stage,startedAt', 'id'),
    ('fir_intake', 'id,uploadedById,declaredMimeType,detectedMimeType,sizeBytes,sha256Hash,sha512Hash,storageKey,uploadedAt', 'id'),
    ('case_fir_choice', '*', 'id'),
    ('file_time_reading', '*', 'id'),
    ('collection_statement', '*', 'id'),
    ('time_explanation', '*', 'id'),
    ('check_run', '*', 'id'),
    ('check_run_input', '*', 'runId,evidenceVersionId'),
    ('observation', '*', 'id'),
    ('claim', '*', 'id'),
    ('claim_observation', '*', 'claimId,observationId'),
    ('finding', '*', 'id'),
    ('finding_source', '*', 'id'),
    ('source_relationship', '*', 'id'),
    ('review_event', '*', 'id'),
    ('download_receipt', 'id,userId,evidenceFileId,grantId,deliveredSha256,watermarkId,sizeBytes,at', 'id'),
    ('case_export', 'id,caseId,exportedById,createdAt,needsApproval', 'id'),
    ('audit_log', '*', 'id'),
    ('ledger_anchor', '*', 'id'),
    ('direct_account', '*', 'store,name'),
    ('direct_record', '*', 'seq'),
    ('stored_file_check', 'evidenceFileId', 'evidenceFileId'),
    ('outside_change', 'id,subject,kind,evidenceFileId,caseId,createdAt', 'id'),
    ('direct_watch', 'id', 'id')
$$;

-- One transaction after the other, so that a number that is missing later was taken away and never just skipped.
CREATE FUNCTION add_direct_change(
  kind text, table_name text, row_id text, case_id text, operation text, changed text[], fixed boolean, old_print text, new_print text
) RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('direct_row_change', 0));
  INSERT INTO "direct_row_change" ("seq", "at", "txid", "kind", "account", "actingAs", "program", "address", "tableName", "rowId", "caseId",
    "operation", "columns", "fixedColumn", "oldPrint", "newPrint")
  SELECT coalesce((SELECT max("seq") FROM "direct_row_change"), 0) + 1, clock_timestamp() AT TIME ZONE 'UTC', pg_current_xact_id()::text::bigint,
    kind, direct_login(), CASE WHEN current_setting('role') = 'none' THEN session_user::text ELSE current_setting('role') END,
    nullif(left(current_setting('application_name'), 100), ''), host(inet_client_addr()), table_name, row_id, case_id,
    operation, changed, fixed, old_print, new_print;
END
$$;

-- pg_temp comes last in every search path: otherwise somebody's own temporary table "direct_account" would be read first.
-- The account that signed in. SET ROLE and SET SESSION AUTHORIZATION do not change it.
CREATE FUNCTION direct_login() RETURNS text LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT pg_get_userbyid(usesysid)::text FROM pg_stat_get_activity(pg_backend_pid())), session_user::text)
$$;

CREATE FUNCTION note_direct_change() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  login text := direct_login();
  program text := current_setting('application_name');
  wanted text := 'APPLICATION';
  usual boolean;
  was jsonb;
  is_now jsonb;
  item jsonb;
  changed text[] := '{}';
  fixed boolean := true;
  case_id text;
BEGIN
  IF TG_TABLE_NAME = 'direct_record' THEN wanted := 'RECORDER'; END IF;
  -- With no separate accounts, application and owner are the same account, and only the program tells them apart.
  IF EXISTS (SELECT 1 FROM "direct_account" WHERE "store" = 'DATABASE' AND "kind" = wanted AND "endedAt" IS NULL) THEN
    usual := EXISTS (SELECT 1 FROM "direct_account" WHERE "store" = 'DATABASE' AND "kind" = wanted AND "endedAt" IS NULL AND "name" = login);
  ELSE
    usual := login = (SELECT pg_get_userbyid(relowner)::text FROM pg_class WHERE oid = TG_RELID);
  END IF;
  usual := usual AND session_user::text = login
    AND program = CASE wanted WHEN 'RECORDER' THEN 'crimenet-recorder' ELSE 'crimenet-server' END;
  IF usual AND TG_OP = 'INSERT' THEN RETURN NULL; END IF;

  IF TG_LEVEL = 'STATEMENT' THEN
    PERFORM add_direct_change('ROW', TG_TABLE_NAME, NULL, NULL, TG_OP, '{}', true, NULL, NULL);
    RETURN NULL;
  END IF;

  IF TG_OP <> 'INSERT' THEN was := to_jsonb(OLD); END IF;
  IF TG_OP <> 'DELETE' THEN is_now := to_jsonb(NEW); END IF;
  item := coalesce(is_now, was);
  IF TG_OP = 'UPDATE' THEN
    SELECT coalesce(array_agg(key ORDER BY key), '{}') INTO changed FROM jsonb_object_keys(item) AS key WHERE is_now -> key IS DISTINCT FROM was -> key;
    IF changed = '{}' THEN RETURN NULL; END IF;
    fixed := TG_ARGV[0] = '*' OR changed && string_to_array(TG_ARGV[0], ',');
    IF usual AND NOT fixed THEN RETURN NULL; END IF;
  END IF;

  case_id := item ->> 'caseId';
  IF case_id IS NULL AND item ? 'evidenceFileId' THEN
    SELECT "caseId" INTO case_id FROM "evidence_file" WHERE "id" = item ->> 'evidenceFileId';
  END IF;
  PERFORM add_direct_change('ROW', TG_TABLE_NAME,
    (SELECT string_agg(item ->> key, ':') FROM unnest(string_to_array(TG_ARGV[1], ',')) AS key), case_id, TG_OP, changed, fixed,
    encode(sha256(convert_to(was::text, 'UTF8')), 'hex'), encode(sha256(convert_to(is_now::text, 'UTF8')), 'hex'));
  RETURN NULL;
END
$$;

-- ALWAYS: "SET session_replication_role = replica" stops ordinary triggers, and not these.
DO $$
DECLARE
  watched record;
BEGIN
  FOR watched IN SELECT * FROM direct_watch_list() LOOP
    EXECUTE format('CREATE TRIGGER direct_change AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION note_direct_change(%L, %L)',
      watched.name, watched.fixed, watched.keys);
    EXECUTE format('CREATE TRIGGER direct_truncate AFTER TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION note_direct_change()', watched.name);
    EXECUTE format('ALTER TABLE %I ENABLE ALWAYS TRIGGER direct_change', watched.name);
    EXECUTE format('ALTER TABLE %I ENABLE ALWAYS TRIGGER direct_truncate', watched.name);
  END LOOP;
END
$$;

-- What was recorded stays.
CREATE FUNCTION direct_records_stay() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% keeps what was recorded', TG_TABLE_NAME;
END
$$;
CREATE TRIGGER direct_stays BEFORE UPDATE OR DELETE ON "direct_row_change" FOR EACH ROW EXECUTE FUNCTION direct_records_stay();
CREATE TRIGGER direct_stays BEFORE UPDATE OR DELETE ON "direct_record" FOR EACH ROW EXECUTE FUNCTION direct_records_stay();
CREATE TRIGGER direct_stays BEFORE DELETE ON "outside_change" FOR EACH ROW EXECUTE FUNCTION direct_records_stay();
CREATE TRIGGER direct_stays_whole BEFORE TRUNCATE ON "direct_row_change" FOR EACH STATEMENT EXECUTE FUNCTION direct_records_stay();
CREATE TRIGGER direct_stays_whole BEFORE TRUNCATE ON "direct_record" FOR EACH STATEMENT EXECUTE FUNCTION direct_records_stay();
CREATE TRIGGER direct_stays_whole BEFORE TRUNCATE ON "outside_change" FOR EACH STATEMENT EXECUTE FUNCTION direct_records_stay();
DO $$
DECLARE
  name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['direct_row_change', 'direct_record', 'outside_change'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ALWAYS TRIGGER direct_stays', name);
    EXECUTE format('ALTER TABLE %I ENABLE ALWAYS TRIGGER direct_stays_whole', name);
  END LOOP;
END
$$;

-- Which part of the watch is switched off or gone.
CREATE FUNCTION missing_direct_watch() RETURNS text[] LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(array_agg(part ORDER BY part), '{}') FROM (
    SELECT w.name || '.' || t.name AS part
    FROM direct_watch_list() w CROSS JOIN (VALUES ('direct_change'), ('direct_truncate')) AS t(name)
    WHERE NOT EXISTS (SELECT 1 FROM pg_trigger g WHERE g.tgrelid = to_regclass(format('public.%I', w.name)) AND g.tgname = t.name AND g.tgenabled = 'A')
    UNION ALL
    SELECT r.name || '.' || t.name
    FROM (VALUES ('direct_row_change'), ('direct_record'), ('outside_change')) AS r(name) CROSS JOIN (VALUES ('direct_stays'), ('direct_stays_whole')) AS t(name)
    WHERE NOT EXISTS (SELECT 1 FROM pg_trigger g WHERE g.tgrelid = to_regclass(format('public.%I', r.name)) AND g.tgname = t.name AND g.tgenabled = 'A')
    UNION ALL
    SELECT 'schema.' || e.name FROM (VALUES ('direct_schema_change'), ('direct_schema_drop')) AS e(name)
    WHERE NOT EXISTS (SELECT 1 FROM pg_event_trigger v WHERE v.evtname = e.name AND v.evtenabled = 'A')
  ) AS missing
$$;

-- One fingerprint over the watch itself, to see a function that was replaced by one that does nothing.
CREATE FUNCTION direct_watch_print() RETURNS text LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT encode(sha256(convert_to(coalesce(string_agg(part, E'\n' ORDER BY part), ''), 'UTF8')), 'hex') FROM (
    SELECT pg_get_triggerdef(oid) || tgenabled::text AS part FROM pg_trigger WHERE tgname IN ('direct_change', 'direct_truncate', 'direct_stays', 'direct_stays_whole')
    UNION ALL
    SELECT proname || prosrc || prosecdef::text FROM pg_proc WHERE pronamespace = 'public'::regnamespace
      AND proname IN ('direct_watch_list', 'add_direct_change', 'direct_login', 'note_direct_change', 'note_schema_change', 'direct_records_stay', 'missing_direct_watch', 'direct_watch_print')
    UNION ALL
    SELECT evtname::text || evtenabled::text FROM pg_event_trigger WHERE evtname IN ('direct_schema_change', 'direct_schema_drop')
  ) AS parts
$$;

-- Changes to tables, triggers and functions. "columns" names what of the watch was off at that moment.
CREATE FUNCTION note_schema_change() RETURNS event_trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  item record;
  missing text[] := ARRAY(SELECT part FROM unnest(missing_direct_watch()) AS part WHERE part NOT LIKE 'schema.%');
BEGIN
  IF TG_EVENT = 'sql_drop' THEN
    FOR item IN SELECT object_identity FROM pg_event_trigger_dropped_objects() WHERE original AND NOT is_temporary LOOP
      PERFORM add_direct_change('SCHEMA', left(item.object_identity, 200), NULL, NULL, TG_TAG, missing, missing <> '{}', NULL, NULL);
    END LOOP;
  ELSE
    FOR item IN SELECT DISTINCT coalesce(object_identity, object_type, '') AS object_identity
      FROM pg_event_trigger_ddl_commands() WHERE coalesce(schema_name, '') NOT LIKE 'pg\_temp%' LOOP
      PERFORM add_direct_change('SCHEMA', left(item.object_identity, 200), NULL, NULL, TG_TAG, missing, missing <> '{}', NULL, NULL);
    END LOOP;
  END IF;
END
$$;

-- Only a superuser may make these. Where migrations run without one, missing_direct_watch() names them as missing.
DO $$
BEGIN
  IF current_setting('is_superuser') = 'on' THEN
    CREATE EVENT TRIGGER direct_schema_change ON ddl_command_end EXECUTE FUNCTION note_schema_change();
    CREATE EVENT TRIGGER direct_schema_drop ON sql_drop EXECUTE FUNCTION note_schema_change();
    ALTER EVENT TRIGGER direct_schema_change ENABLE ALWAYS;
    ALTER EVENT TRIGGER direct_schema_drop ENABLE ALWAYS;
  END IF;
END
$$;
