const KnowledgeDocument = require('../../models/KnowledgeDocument');
const { STARTER_KNOWLEDGE_CORPUS } = require('../../data/knowledgeCorpus');
const { searchAtlasDocuments } = require('./atlasVectorSearch');

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'are', 'but', 'not', 'you', 'all', 'can', 'had', 'her',
  'was', 'one', 'our', 'out', 'has', 'have', 'been', 'this', 'that', 'with',
  'from', 'they', 'will', 'would', 'there', 'their', 'what', 'about', 'which',
  'when', 'make', 'like', 'time', 'just', 'know', 'take', 'into', 'your', 'some',
  'could', 'them', 'very', 'feel', 'feeling'
]);

const MAX_QUERY_TERMS = 24;
const MAX_CANDIDATE_DOCUMENTS = 24;
const MIN_ATLAS_SCORE = 0.65;

function normalizeTenantId(tenantId) {
  if (typeof tenantId !== 'string') return 'global';
  const trimmed = tenantId.trim();
  if (!trimmed || trimmed.length > 100 || !/^[a-zA-Z0-9._-]+$/.test(trimmed)) {
    return 'global';
  }
  return trimmed;
}

function estimateTokens(text) {
  if (typeof text !== 'string' || !text) return 0;
  return Math.ceil(text.length / 4);
}

function chunkText(content, { documentId, maxChunkChars = 500, overlapChars = 60 } = {}) {
  if (typeof content !== 'string' || !content.trim()) return [];
  const clean = content.trim().replace(/\s+/g, ' ');
  if (clean.length <= maxChunkChars) {
    return [{
      chunkId: `${documentId}:0`,
      text: clean,
      tokenEstimate: estimateTokens(clean)
    }];
  }

  const chunks = [];
  let start = 0;
  let index = 0;
  while (start < clean.length) {
    let end = Math.min(clean.length, start + maxChunkChars);
    if (end < clean.length) {
      const lastPeriod = clean.lastIndexOf('. ', end);
      const lastSpace = clean.lastIndexOf(' ', end);
      if (lastPeriod > start + maxChunkChars * 0.5) {
        end = lastPeriod + 1;
      } else if (lastSpace > start + maxChunkChars * 0.5) {
        end = lastSpace;
      }
    }
    const text = clean.slice(start, end).trim();
    if (text) {
      chunks.push({
        chunkId: `${documentId}:${index}`,
        text,
        tokenEstimate: estimateTokens(text)
      });
      index += 1;
    }
    if (end >= clean.length) break;
    start = Math.max(start + 1, end - overlapChars);
  }
  return chunks;
}

function tokenize(text) {
  if (typeof text !== 'string') return [];
  return text
    .replace(/\[(?:EMAIL|PHONE|SSN|REDACTED_NUMBER)\]/gi, ' ')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((tok) => tok.length >= 2 && !STOP_WORDS.has(tok));
}

function cosineSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function scoreChunkLexical(queryTokens, doc, chunk) {
  if (queryTokens.length === 0) return 0;
  const textLower = chunk.text.toLowerCase();
  const titleLower = (doc.title || '').toLowerCase();
  const tags = Array.isArray(doc.tags) ? doc.tags.map((t) => String(t).toLowerCase()) : [];

  let score = 0;
  for (const token of queryTokens) {
    if (tags.includes(token)) score += 3;
    if (titleLower.includes(token)) score += 2;
    if (textLower.includes(token)) score += 1;
  }
  return score / queryTokens.length;
}

/**
 * Upsert a curated knowledge document into the isolated knowledge_documents collection.
 */
async function upsertKnowledgeDocument(input, { insertOnly = false } = {}) {
  const tenantId = normalizeTenantId(input.tenantId);
  const chunks = Array.isArray(input.chunks) && input.chunks.length > 0
    ? input.chunks
    : chunkText(input.content, { documentId: input.documentId });

  return KnowledgeDocument.findOneAndUpdate(
    { tenantId, documentId: input.documentId },
    {
      [insertOnly ? '$setOnInsert' : '$set']: {
        tenantId,
        documentId: input.documentId,
        title: input.title,
        category: input.category || 'general',
        source: input.source,
        version: input.version || '1.0.0',
        approved: Boolean(input.approved),
        approvedBy: input.approved ? (input.approvedBy || 'system') : null,
        approvedAt: input.approved ? (input.approvedAt || new Date()) : null,
        tags: Array.isArray(input.tags) ? input.tags : [],
        content: input.content,
        chunks,
        metadata: input.metadata || {},
        ...(insertOnly ? { createdAt: new Date(), updatedAt: new Date() } : {})
      }
    },
    { upsert: true, new: true, runValidators: true, ...(insertOnly ? { timestamps: false } : {}) }
  ).lean();
}

/**
 * Idempotently seed the starter curated corpus into MongoDB.
 */
async function seedStarterCorpus() {
  const results = [];
  for (const doc of STARTER_KNOWLEDGE_CORPUS) {
    results.push(await upsertKnowledgeDocument(doc, { insertOnly: true }));
  }
  return results;
}

/**
 * Tenant-scoped, approval-gated retrieval over curated knowledge_documents.
 * Supports optional queryEmbedding for vector scoring alongside lexical overlap.
 */
async function searchApprovedChunks({
  query,
  tenantId = 'global',
  categories = null,
  topK = 3,
  minScore = 0.25,
  queryEmbedding = null,
  useAtlasVector = false
} = {}) {
  const safeTenant = normalizeTenantId(tenantId);
  const allowedTenants = safeTenant === 'global' ? ['global'] : ['global', safeTenant];
  const filter = {
    approved: true,
    tenantId: { $in: allowedTenants }
  };
  if (Array.isArray(categories) && categories.length > 0) {
    filter.category = { $in: categories };
  }

  const queryTokens = [...new Set(tokenize(query))].slice(0, MAX_QUERY_TERMS);
  if (!queryTokens.length) return [];

  const docs = useAtlasVector
    ? await searchAtlasDocuments(query, filter, Math.min(topK * 3, MAX_CANDIDATE_DOCUMENTS))
    : await KnowledgeDocument.find({ ...filter, $text: { $search: queryTokens.join(' ') } })
      .select('documentId tenantId title category source version tags chunks')
      .sort({ relevance: { $meta: 'textScore' }, _id: 1 })
      .limit(MAX_CANDIDATE_DOCUMENTS)
      .maxTimeMS(1500)
      .lean();
  const scored = [];

  for (const doc of docs) {
    const chunks = (doc.chunks ?? []).map(chunk => ({ chunk, lexical: scoreChunkLexical(queryTokens, doc, chunk) }));
    const candidates = useAtlasVector ? chunks.sort((a, b) => b.lexical - a.lexical).slice(0, 1) : chunks;
    for (const { chunk, lexical } of candidates) {
      const vector = (queryEmbedding && Array.isArray(chunk.embedding))
        ? cosineSimilarity(queryEmbedding, chunk.embedding)
        : 0;
      const score = useAtlasVector ? doc.score : queryEmbedding && Array.isArray(chunk.embedding)
        ? (vector * 0.7 + Math.min(lexical, 3) / 3 * 0.3)
        : lexical;

      if (Number.isFinite(score) && score >= (useAtlasVector ? Math.max(minScore, MIN_ATLAS_SCORE) : minScore)) {
        scored.push({
          documentId: doc.documentId,
          chunkId: chunk.chunkId,
          tenantId: doc.tenantId,
          title: doc.title,
          category: doc.category,
          source: doc.source,
          version: doc.version,
          text: chunk.text,
          tokenEstimate: chunk.tokenEstimate || estimateTokens(chunk.text),
          score: Number(score.toFixed(4))
        });
      }
    }
  }

  scored.sort((a, b) => b.score - a.score);
  const sources = new Set();
  const distinct = [];
  const repeated = [];
  for (const chunk of scored) {
    const key = `${chunk.tenantId}/${chunk.documentId}`;
    if (sources.has(key)) repeated.push(chunk);
    else distinct.push(chunk);
    sources.add(key);
  }
  return distinct.concat(repeated).slice(0, Math.max(1, Math.min(topK, 10)));
}

module.exports = {
  normalizeTenantId,
  estimateTokens,
  chunkText,
  tokenize,
  upsertKnowledgeDocument,
  seedStarterCorpus,
  searchApprovedChunks
};
