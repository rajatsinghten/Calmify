const mongoose = require('mongoose');
const KnowledgeDocument = require('../../models/KnowledgeDocument');
const { chunkText } = require('./knowledgeStore');

const categories = KnowledgeDocument.schema.path('category').enumValues;
const reviewedSourcePattern = /^https:\/\//i;
const identityPattern = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/;
const versionPattern = /^\d{1,9}\.\d{1,9}\.\d{1,9}$/;

class KnowledgeGovernanceError extends Error {}

const draftSchema = new mongoose.Schema({
  tenantId: String,
  documentId: String,
  version: String,
  title: String,
  category: String,
  source: String,
  tags: [String],
  content: String,
  submittedBy: String
}, { collection: 'knowledge_drafts', timestamps: true });
draftSchema.index({ tenantId: 1, documentId: 1, version: 1 }, { unique: true });
const KnowledgeDraft = mongoose.model('KnowledgeDraft', draftSchema);

function requiredText(value, field, max) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) {
    throw new KnowledgeGovernanceError(`${field} must be nonempty text of at most ${max} characters.`);
  }
  return value.trim();
}

function identity(tenantId, documentId, version) {
  if (![tenantId, documentId].every(value => typeof value === 'string' && identityPattern.test(value)) ||
      typeof version !== 'string' || !versionPattern.test(version)) {
    throw new KnowledgeGovernanceError('Supply an explicit tenant, document ID, and numeric major.minor.patch version.');
  }
  return { tenantId, documentId, version };
}

function operator(value) {
  const actor = requiredText(value, 'Operator ID', 120);
  if (/\s/.test(actor)) throw new KnowledgeGovernanceError('Operator ID must be a single identifier.');
  return actor.toLowerCase();
}

async function submitDraft(input, submittedBy) {
  const key = identity(input.tenantId, input.documentId, input.version);
  const title = requiredText(input.title, 'Title', 200);
  const source = requiredText(input.source, 'Source', 300);
  let url;
  try { url = new URL(source); } catch { throw new KnowledgeGovernanceError('Source must be an HTTPS URL.'); }
  if (!reviewedSourcePattern.test(source) || url.username || url.password) {
    throw new KnowledgeGovernanceError('Source must be an HTTPS URL without credentials.');
  }
  if (!categories.includes(input.category)) throw new KnowledgeGovernanceError('Unsupported knowledge category.');
  const content = requiredText(input.content, 'Content', 16_000);
  const tags = input.tags ?? [];
  if (!Array.isArray(tags) || tags.length > 12) throw new KnowledgeGovernanceError('Supply at most 12 tags.');
  await KnowledgeDraft.init();
  return KnowledgeDraft.create({
    ...key, title, source: url.href, category: input.category, content,
    tags: [...new Set(tags.map(tag => requiredText(tag, 'Tag', 40)))],
    submittedBy: operator(submittedBy)
  });
}

function isNewer(candidate, previous) {
  const parts = previous.split('.').map(Number);
  for (const [index, number] of candidate.split('.').map(Number).entries()) {
    if (number !== parts[index]) return number > parts[index];
  }
  return false;
}

async function publishDraft(key, reviewedBy, previousVersion) {
  const { tenantId, documentId, version } = identity(key.tenantId, key.documentId, key.version);
  const reviewer = operator(reviewedBy);
  if (previousVersion !== undefined &&
      ((typeof previousVersion !== 'string' || !versionPattern.test(previousVersion)) || !isNewer(version, previousVersion))) {
    throw new KnowledgeGovernanceError('The new version must be greater than the expected published version.');
  }
  const draft = await KnowledgeDraft.findOne({ tenantId, documentId, version }).lean();
  if (!draft) throw new KnowledgeGovernanceError('Draft version not found.');
  if (draft.submittedBy === reviewer) throw new KnowledgeGovernanceError('Use a different operator ID for review.');
  const approvedAt = new Date();
  const published = {
    tenantId, documentId, version,
    title: draft.title, category: draft.category, source: draft.source,
    tags: draft.tags, content: draft.content, chunks: chunkText(draft.content, { documentId }),
    approved: true, approvedBy: reviewer, approvedAt,
    metadata: { submittedBy: draft.submittedBy, draftId: draft._id, previousVersion: previousVersion ?? null }
  };
  await KnowledgeDocument.init();
  if (previousVersion === undefined) return KnowledgeDocument.create(published);
  const result = await KnowledgeDocument.findOneAndUpdate(
    { tenantId, documentId, version: previousVersion }, { $set: published }, { new: true, runValidators: true }
  );
  if (!result) throw new KnowledgeGovernanceError('The published version changed. Review the current version before retrying.');
  return result;
}

async function revokeVersion(key, revokedBy) {
  const result = await KnowledgeDocument.findOneAndUpdate(
    { ...identity(key.tenantId, key.documentId, key.version), approved: true },
    { $set: { approved: false, 'metadata.revokedBy': operator(revokedBy), 'metadata.revokedAt': new Date() } },
    { new: true }
  );
  if (!result) throw new KnowledgeGovernanceError('No approved version matches the requested document.');
  return result;
}

module.exports = { KnowledgeDraft, KnowledgeGovernanceError, submitDraft, publishDraft, revokeVersion };
