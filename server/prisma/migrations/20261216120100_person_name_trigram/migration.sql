-- Entity resolution matches names with the trigram operator; without the extension it fails.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX "person_name_normalized_trgm_idx" ON "person" USING GIN ("nameNormalized" gin_trgm_ops);
