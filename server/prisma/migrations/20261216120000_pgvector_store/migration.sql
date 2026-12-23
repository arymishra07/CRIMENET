CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE "vector_record" (
    "index_name" TEXT NOT NULL,
    "namespace" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "embedding" vector NOT NULL,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vector_record_pkey" PRIMARY KEY ("index_name","namespace","id")
);
