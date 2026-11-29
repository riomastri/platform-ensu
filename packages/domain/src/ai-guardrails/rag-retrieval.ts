export interface RagCandidateChunk {
  id: string
  sourceType: 'destination' | 'experience' | 'itinerary_product' | 'safety_policy'
  sourceId: string
  title: string
  contentText: string
  vectorCosineSimilarity: number // [0..1]
  ftsRank?: number | null // 1-based rank from PostgreSQL FTS, null if not matched
}

export interface ScoredRagChunk extends RagCandidateChunk {
  hybridScore: number
}

const VECTOR_WEIGHT = 0.65
const FTS_RRF_WEIGHT = 0.35
const RRF_K = 60

/**
 * Menghitung skor Hybrid RAG (`0.65` kosinus vektor + `0.35` RRF dari FTS).
 */
export function rankHybridRagChunks(
  candidates: readonly RagCandidateChunk[],
  limit: number = 5,
): ScoredRagChunk[] {
  return candidates
    .map((c) => {
      const rrfScore =
        c.ftsRank && c.ftsRank > 0 ? 1 / (RRF_K + c.ftsRank) : 0
      // Normalize RRF relative to max possible 1/(60+1)
      const normalizedRrf = rrfScore * (RRF_K + 1)
      const hybridScore =
        VECTOR_WEIGHT * Math.max(0, Math.min(1, c.vectorCosineSimilarity)) +
        FTS_RRF_WEIGHT * Math.min(1, normalizedRrf)
      return {
        ...c,
        hybridScore,
      }
    })
    .sort((a, b) => b.hybridScore - a.hybridScore)
    .slice(0, limit)
}
