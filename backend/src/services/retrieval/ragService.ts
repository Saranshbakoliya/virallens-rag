import { env } from "../../config/env.js";
import type {
  MessageCitation,
  MessageRow,
} from "../../repositories/conversationRepository.js";
import {
  countReadyActiveDocumentsForUser,
  searchChunksHybridForUser,
  type HybridSearchHit,
} from "../../repositories/documentRepository.js";
import {
  openaiChatProvider,
  openaiEmbeddingProvider,
} from "../ai/openaiProvider.js";
import type { GroundedSourceBlock } from "../ai/types.js";

const ABSTENTION_PREFIX =
  "I don't have enough evidence in your active documents to answer that.";

function formatInlineCitation(hit: HybridSearchHit): string {
  const parts = [hit.document_title, `v${hit.version_number}`];
  if (hit.page_number !== null) {
    parts.push(`p. ${hit.page_number}`);
  } else if (hit.section_title) {
    parts.push(`Section: ${hit.section_title}`);
  }
  return `[${parts.join(", ")}]`;
}

function passesRelevanceGate(hit: HybridSearchHit): boolean {
  if (hit.vector_similarity !== null) {
    return (
      hit.vector_similarity >= env.RAG_SIMILARITY_THRESHOLD ||
      hit.keyword_rank >= 0.05
    );
  }
  return hit.keyword_rank > 0;
}

export async function answerUserQuestionWithRag(params: {
  userId: string;
  question: string;
  documentIds?: string[];
  history: MessageRow[];
}): Promise<{
  abstained: boolean;
  answer: string;
  citations: MessageCitation[];
}> {
  const readyDocCount = await countReadyActiveDocumentsForUser(
    params.userId,
    params.documentIds
  );

  if (readyDocCount === 0) {
    return {
      abstained: true,
      answer: `${ABSTENTION_PREFIX} You do not have any ready active documents in this scope yet.`,
      citations: [],
    };
  }

  let queryEmbedding: number[] | null = null;
  if (openaiEmbeddingProvider.isConfigured()) {
    const vectors = await openaiEmbeddingProvider.embedTexts([params.question]);
    queryEmbedding = vectors[0] ?? null;
  }

  const rawHits = await searchChunksHybridForUser({
    userId: params.userId,
    queryText: params.question,
    queryEmbedding,
    limit: env.RAG_TOP_K,
    documentIds: params.documentIds,
  });

  const relevantHits = rawHits.filter(passesRelevanceGate);

  if (relevantHits.length === 0) {
    return {
      abstained: true,
      answer: `${ABSTENTION_PREFIX} None of your active documents matched with sufficient relevance.`,
      citations: [],
    };
  }

  const numberedSources: GroundedSourceBlock[] = relevantHits.map(
    (hit, idx) => ({
      sourceNumber: idx + 1,
      documentTitle: hit.document_title,
      filename: hit.original_filename,
      versionNumber: hit.version_number,
      pageNumber: hit.page_number,
      sectionTitle: hit.section_title,
      chunkType: hit.chunk_type,
      content: hit.content,
    })
  );

  const toCitation = (
    hit: HybridSearchHit,
    sourceNumber: number,
    cited: boolean
  ): MessageCitation => ({
    sourceNumber,
    chunkId: hit.chunk_id,
    documentId: hit.document_id,
    documentVersionId: hit.document_version_id,
    documentTitle: hit.document_title,
    filename: hit.original_filename,
    versionNumber: hit.version_number,
    pageNumber: hit.page_number,
    sectionTitle: hit.section_title,
    chunkType: hit.chunk_type,
    excerpt: hit.content,
    score: Number(hit.rrf_score),
    vectorSimilarity:
      hit.vector_similarity !== null ? Number(hit.vector_similarity) : null,
    keywordRank: Number(hit.keyword_rank),
    cited,
  });

  if (!openaiChatProvider.isConfigured()) {
    const topHits = relevantHits.slice(0, 3);
    const citations = topHits.map((hit, idx) => toCitation(hit, idx + 1, true));
    const lines = topHits.map(
      (hit) =>
        `• ${hit.content.slice(0, 260).replace(/\s+/g, " ").trim()} ${formatInlineCitation(hit)}`
    );

    return {
      abstained: false,
      answer:
        `Matched ${citations.length} relevant excerpt(s) from your active documents (extractive fallback — configure OPENAI_API_KEY for full LLM synthesis):\n\n` +
        lines.join("\n"),
      citations,
    };
  }

  const llmResult = await openaiChatProvider.generateGroundedAnswer({
    question: params.question,
    sources: numberedSources,
    history: params.history.map((m) => ({
      role: m.role,
      content: m.content,
    })),
  });

  const validSourceSet = new Set(
    llmResult.citedSourceNumbers.filter(
      (n) => n >= 1 && n <= relevantHits.length
    )
  );

  // Guardrail: never return an un-cited non-abstention
  if (llmResult.abstained || validSourceSet.size === 0) {
    const answer = llmResult.answer.startsWith(ABSTENTION_PREFIX)
      ? llmResult.answer
      : ABSTENTION_PREFIX;
    return {
      abstained: true,
      answer,
      citations: [],
    };
  }

  const citedCitations = relevantHits
    .map((hit, idx) => toCitation(hit, idx + 1, validSourceSet.has(idx + 1)))
    .filter((c) => c.cited);

  return {
    abstained: false,
    answer: llmResult.answer,
    citations: citedCitations,
  };
}
