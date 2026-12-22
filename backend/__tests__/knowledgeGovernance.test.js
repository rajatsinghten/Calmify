const { connectTestDb, clearTestDb, closeTestDb } = require('./helpers/testDb');
const { submitDraft, publishDraft, revokeVersion } = require('../infrastructure/rag/knowledgeGovernance');
const { searchApprovedChunks } = require('../infrastructure/rag/knowledgeStore');
const KnowledgeDocument = require('../models/KnowledgeDocument');

const document = {
  tenantId: 'org-review', documentId: 'sample-coping', version: '1.0.0',
  title: 'Synthetic grounding guide', source: 'https://example.test/guide',
  category: 'grounding', content: 'Synthetic grounding exercise for testing.', tags: ['grounding']
};
const search = tenantId => searchApprovedChunks({ query: 'synthetic grounding', tenantId });

beforeAll(async () => {
  await connectTestDb();
  await KnowledgeDocument.init();
});
afterEach(clearTestDb);
afterAll(closeTestDb);

test('draft text stays outside retrieval until reviewed, and revocation removes it', async () => {
  await submitDraft({ ...document, approved: true }, 'submitter');
  expect(await search(document.tenantId)).toEqual([]);
  await expect(publishDraft(document, 'SUBMITTER')).rejects.toThrow('different operator');
  const published = await publishDraft(document, 'reviewer');
  expect(published.metadata.submittedBy).toBe('submitter');
  expect(published.approvedBy).toBe('reviewer');
  expect(await search('global')).toEqual([]);
  expect((await search(document.tenantId))[0].version).toBe('1.0.0');
  await revokeVersion(document, 'reviewer');
  expect(await search(document.tenantId)).toEqual([]);
});

test('publication replaces only the expected version and preserves draft history', async () => {
  await submitDraft(document, 'submitter');
  await publishDraft(document, 'reviewer');
  const update = { ...document, version: '1.1.0', content: 'Revised synthetic grounding exercise.' };
  await submitDraft(update, 'submitter');
  await expect(publishDraft(update, 'reviewer', '0.9.0')).rejects.toThrow('version changed');
  await expect(publishDraft(update, 'reviewer')).rejects.toMatchObject({ code: 11000 });
  const published = await publishDraft(update, 'reviewer', '1.0.0');
  expect(published.metadata.previousVersion).toBe('1.0.0');
  expect((await search(document.tenantId))[0].version).toBe('1.1.0');
  await expect(revokeVersion(document, 'reviewer')).rejects.toThrow('No approved version');
  await expect(submitDraft(document, 'someone-else')).rejects.toMatchObject({ code: 11000 });
});

test('rejects unsafe source URLs and implicit tenant selection', async () => {
  await expect(submitDraft({ ...document, source: 'https://user:pass@example.test/' }, 'submitter'))
    .rejects.toThrow('without credentials');
  await expect(submitDraft({ ...document, tenantId: '' }, 'submitter')).rejects.toThrow('explicit tenant');
});
