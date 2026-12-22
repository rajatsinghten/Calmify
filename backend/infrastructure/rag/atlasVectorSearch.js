const KnowledgeDocument = require('../../models/KnowledgeDocument');

const indexName = 'calmify_knowledge_vector_v1';
const embeddingModel = 'voyage-4-lite';
const embeddingPath = 'content';
const filterPaths = ['approved', 'tenantId', 'category'];

const indexDefinition = {
  name: indexName,
  type: 'vectorSearch',
  definition: {
    fields: [
      { type: 'autoEmbed', modality: 'text', path: embeddingPath, model: embeddingModel },
      ...filterPaths.map(path => ({ type: 'filter', path }))
    ]
  }
};

async function searchAtlasDocuments(query, filter, limit) {
  return KnowledgeDocument.aggregate([
    {
      $vectorSearch: {
        index: indexName,
        path: embeddingPath,
        model: embeddingModel,
        query: { text: query },
        numCandidates: limit * 20,
        limit,
        filter
      }
    },
    // Search is eventually consistent. Recheck visibility against the source
    // records before returning content, including after approval is revoked.
    { $match: filter },
    {
      $project: {
        documentId: 1, tenantId: 1, title: 1, category: 1, source: 1,
        version: 1, tags: 1, 'chunks.chunkId': 1, 'chunks.text': 1,
        'chunks.tokenEstimate': 1, score: { $meta: 'vectorSearchScore' }
      }
    }
  ]).option({ maxTimeMS: 3500 }).exec();
}

module.exports = { indexDefinition, searchAtlasDocuments };
