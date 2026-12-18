const mongoose = require('mongoose');

const knowledgeChunkSchema = new mongoose.Schema({
  chunkId: { type: String, required: true },
  text: { type: String, required: true },
  tokenEstimate: { type: Number, default: 0, min: 0 },
  embedding: { type: [Number], default: undefined }
}, { _id: false });

/**
 * Curated, approved knowledge documents for enterprise RAG.
 * Strictly separated from user-generated collections (messages, aichats, notes).
 */
const knowledgeDocumentSchema = new mongoose.Schema({
  documentId: { type: String, required: true, trim: true },
  tenantId: { type: String, required: true, default: 'global', trim: true, index: true },
  title: { type: String, required: true, trim: true, maxlength: 200 },
  category: {
    type: String,
    enum: ['coping', 'psychoeducation', 'crisis', 'grounding', 'cbt', 'sleep', 'general'],
    default: 'general',
    index: true
  },
  source: { type: String, required: true, trim: true, maxlength: 300 },
  version: { type: String, default: '1.0.0', trim: true },
  approved: { type: Boolean, default: false, index: true },
  approvedBy: { type: String, default: null },
  approvedAt: { type: Date, default: null },
  tags: { type: [String], default: [] },
  content: { type: String, required: true },
  chunks: { type: [knowledgeChunkSchema], default: [] },
  metadata: { type: mongoose.Schema.Types.Mixed, default: {} }
}, {
  timestamps: true,
  collection: 'knowledge_documents'
});

knowledgeDocumentSchema.index({ tenantId: 1, documentId: 1 }, { unique: true });
knowledgeDocumentSchema.index({ tenantId: 1, approved: 1, category: 1 });
knowledgeDocumentSchema.index({ title: 'text', content: 'text', tags: 'text' });

const KnowledgeDocument = mongoose.models.KnowledgeDocument || mongoose.model('KnowledgeDocument', knowledgeDocumentSchema);

module.exports = KnowledgeDocument;
