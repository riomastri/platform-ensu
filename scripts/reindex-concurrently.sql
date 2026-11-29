-- Optional manual reindex script for zero-downtime production maintenance
-- Run outside a transaction block via: psql "$DIRECT_DATABASE_URL" -f scripts/reindex-concurrently.sql

REINDEX INDEX CONCURRENTLY "ai_knowledge_chunks_embedding_hnsw_idx";
REINDEX INDEX CONCURRENTLY "ai_knowledge_chunks_fts_gin_idx";
REINDEX INDEX CONCURRENTLY "experiences_title_id_trgm_idx";
REINDEX INDEX CONCURRENTLY "experiences_title_en_trgm_idx";
REINDEX INDEX CONCURRENTLY "experiences_slug_trgm_idx";
