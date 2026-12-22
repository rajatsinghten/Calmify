const { connectTestDb, clearTestDb, closeTestDb } = require('./helpers/testDb');
const {
  upsertKnowledgeDocument,
  seedStarterCorpus,
  searchApprovedChunks,
  chunkText
} = require('../infrastructure/rag/knowledgeStore');
const { createRagService, redactQueryPII } = require('../services/ragService');
const { toTransportRequest } = require('../infrastructure/assistant-client');
const request = require('supertest');
const express = require('express');
const { AIChat, User } = require('../models');
const jwt = require('../utils/jwt');
const KnowledgeDocument = require('../models/KnowledgeDocument');
const { Membership } = require('../infrastructure/rag/knowledgeMemberships');
const { evaluateRetrieval } = require('../data/retrievalEvaluation');
const { logger } = require('../config/logger');

const mockCompletion = jest.fn();
jest.mock('openai', () => jest.fn(() => ({ chat: { completions: { create: mockCompletion } } })));
jest.mock('../config/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn() } }));

const originalKey = process.env.GROQ_API_KEY;
process.env.GROQ_API_KEY = 'test-key';
const aiChatbot = require('../utils/aiChatbot');
if (originalKey === undefined) delete process.env.GROQ_API_KEY;
else process.env.GROQ_API_KEY = originalKey;

describe('Enterprise RAG Foundation', () => {
  beforeAll(async () => {
    await connectTestDb();
    await KnowledgeDocument.init();
  });

  afterEach(async () => {
    await clearTestDb();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  test('chunkText splits long documents with bounded chunks and overlap', () => {
    const longText = Array.from({ length: 12 }, (_, i) => `Sentence number ${i + 1} explains a calm breathing exercise.`).join(' ');
    const chunks = chunkText(longText, { documentId: 'doc-long', maxChunkChars: 200, overlapChars: 40 });
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks[0].chunkId).toBe('doc-long:0');
    expect(chunks.every((c) => c.tokenEstimate > 0 && c.text.length <= 220)).toBe(true);
  });

  test('seedStarterCorpus is idempotent and retrieves grounded chunks with citations', async () => {
    await seedStarterCorpus();
    await seedStarterCorpus();

    const service = createRagService();
    const result = await service.retrieveContext({
      query: 'I am feeling anxious and overwhelmed, can we try grounding?',
      tenantId: 'global',
      topK: 2
    });

    expect(result.degraded).toBe(false);
    expect(result.chunks.length).toBeGreaterThan(0);
    expect(result.citations.some((c) => c.documentId === 'grounding-54321')).toBe(true);
    expect(result.contextBlock).toContain('5-4-3-2-1 Sensory Grounding Technique');
  });

  test('re-seeding preserves a revoked approval', async () => {
    await seedStarterCorpus();
    await KnowledgeDocument.updateOne({ documentId: 'breathing-box' }, { approved: false });
    await seedStarterCorpus();
    expect(await KnowledgeDocument.countDocuments({ documentId: 'breathing-box', approved: false })).toBe(1);
  });

  test('AI HTTP chat supplies scoped retrieval to the model and persists its source references', async () => {
    const savedKey = process.env.GROQ_API_KEY;
    process.env.GROQ_API_KEY = 'test-key';
    const app = express();
    app.use(express.json());
    try {
      app.use('/api/ai', require('../routes/ai'));
    } finally {
      process.env.GROQ_API_KEY = savedKey;
    }
    await seedStarterCorpus();
    const user = await User.create({ username: 'rag_http_patient', email: 'rag-http@example.test', password: 'Password1' });
    mockCompletion.mockResolvedValueOnce({ choices: [{ message: { content: 'Try a gentle breath and count slowly.' } }] });

    const res = await request(app).post('/api/ai/chat')
      .set('Authorization', `Bearer ${jwt.generateAccessToken(user)}`)
      .send({ message: 'How do I do box breathing for stress?' });

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ isAIGenerated: true, ragDegraded: false });
    expect(res.body.data.citations).toEqual(expect.arrayContaining([expect.objectContaining({ documentId: 'breathing-box' })]));
    expect(mockCompletion.mock.calls.at(-1)[0].messages[0].content).toContain('Box Breathing for Acute Stress');
    const chat = await AIChat.findById(res.body.data.conversationId).lean();
    expect(chat.messages.at(-1).citations).toEqual(res.body.data.citations);

    await upsertKnowledgeDocument({
      tenantId: 'org-alpha', documentId: 'private-guide', title: 'Quasarmarker',
      source: 'https://example.test/guide', category: 'general', approved: true,
      content: 'Quasarmarker synthetic reference text.', tags: ['quasarmarker']
    });
    await Membership.create({ tenantId: 'org-alpha', userId: user._id, role: 'member', active: true, changedBy: user._id });
    mockCompletion.mockResolvedValueOnce({ choices: [{ message: { content: 'Here is a short reference response.' } }] });
    const scoped = await request(app).post('/api/ai/chat')
      .set('Authorization', `Bearer ${jwt.generateAccessToken(user)}`)
      .set('X-Knowledge-Tenant', 'org-alpha').send({ message: 'quasarmarker' });
    expect(scoped.status).toBe(200);
    expect(scoped.body.data.citations.map(citation => citation.documentId)).toEqual(['private-guide']);
    expect(scoped.body.data.conversationId).not.toBe(res.body.data.conversationId);
    expect(mockCompletion.mock.calls.at(-1)[0].messages[0].content).toContain('Quasarmarker synthetic reference text');
  });

  test('starter retrieval meets the evaluation baseline among unrelated and inaccessible documents', async () => {
    await seedStarterCorpus();
    await KnowledgeDocument.insertMany(Array.from({ length: 72 }, (_, index) => ({
      documentId: `evaluation-decoy-${index}`,
      tenantId: index < 24 ? 'global' : 'private-space',
      approved: index < 48,
      title: index < 24 ? 'Synthetic equipment index' : 'Box breathing and sensory grounding',
      source: 'https://example.test/decoy',
      content: 'Synthetic catalog fixture.',
      chunks: [{ chunkId: '0', text: 'Synthetic catalog fixture.' }]
    })));
    const report = await evaluateRetrieval(createRagService());
    expect(report.results.filter(result => !result.passed)).toEqual([]);
    expect(report.hitRate).toBe(1);
    expect(report.meanReciprocalRank).toBeGreaterThanOrEqual(0.85);
  });

  test('sources with the same document ID in different scopes receive separate citations', async () => {
    for (const tenantId of ['global', 'org-alpha']) {
      await upsertKnowledgeDocument({
        tenantId, documentId: 'shared-key', title: 'Quasarmarker',
        source: 'https://example.test/' + tenantId, approved: true,
        content: 'Quasarmarker example text.'
      });
    }
    const result = await createRagService().retrieveContext({ query: 'quasarmarker', tenantId: 'org-alpha' });
    expect(result.citations.map(source => source.tenantId).sort()).toEqual(['global', 'org-alpha']);
  });

  test('enforces strict tenant isolation and excludes unapproved documents', async () => {
    await upsertKnowledgeDocument({
      documentId: 'global-doc',
      tenantId: 'global',
      title: 'Shared Anxiety Guide',
      category: 'coping',
      source: 'Global Library',
      approved: true,
      tags: ['anxiety'],
      content: 'Shared breathing support for anxiety symptoms.'
    });
    await upsertKnowledgeDocument({
      documentId: 'tenant-a-doc',
      tenantId: 'org-alpha',
      title: 'Alpha Internal Anxiety Protocol',
      category: 'coping',
      source: 'Org Alpha HR',
      approved: true,
      tags: ['anxiety', 'alpha'],
      content: 'Call the Org Alpha employee assistance line for anxiety support.'
    });
    await upsertKnowledgeDocument({
      documentId: 'tenant-b-doc',
      tenantId: 'org-beta',
      title: 'Beta Internal Anxiety Protocol',
      category: 'coping',
      source: 'Org Beta HR',
      approved: true,
      tags: ['anxiety', 'beta'],
      content: 'Confidential Org Beta protocol for anxiety support.'
    });
    await upsertKnowledgeDocument({
      documentId: 'draft-doc',
      tenantId: 'org-alpha',
      title: 'Unapproved Anxiety Draft',
      category: 'coping',
      source: 'Draft',
      approved: false,
      tags: ['anxiety', 'alpha'],
      content: 'This unapproved draft must never be retrieved.'
    });

    const alphaResults = await searchApprovedChunks({
      query: 'alpha beta anxiety protocol',
      tenantId: 'org-alpha',
      topK: 10
    });
    const alphaIds = alphaResults.map((r) => r.documentId);

    expect(alphaIds).toContain('tenant-a-doc');
    expect(alphaIds).toContain('global-doc');
    expect(alphaIds).not.toContain('tenant-b-doc');
    expect(alphaIds).not.toContain('draft-doc');
  });

  test.each([
    ['box breathing for stress', 'breathing-box'],
    ['practice sensory grounding', 'grounding-54321'],
    ['balanced automatic thoughts cbt', 'cbt-thought-record'],
    ['healthy sleep routine and caffeine', 'sleep-hygiene-basics']
  ])('retrieves the expected starter source for %s', async (query, documentId) => {
    await seedStarterCorpus();
    const results = await searchApprovedChunks({ query });
    expect(results.map((result) => result.documentId)).toContain(documentId);
  });

  test('returns no sources for unrelated queries and redaction markers', async () => {
    await seedStarterCorpus();
    await expect(searchApprovedChunks({ query: 'paleontology fossils' })).resolves.toEqual([]);
    await expect(searchApprovedChunks({ query: '[EMAIL] [PHONE]' })).resolves.toEqual([]);
  });

  test('redacts direct PII before passing query to retriever or embedder', async () => {
    const received = { query: null, embedInput: null };
    const service = createRagService({
      embedder: async (text) => {
        received.embedInput = text;
        return [0.1, 0.2];
      },
      retriever: async ({ query }) => {
        received.query = query;
        return [];
      }
    });

    const result = await service.retrieveContext({
      query: 'Help with anxiety, email me at jane.doe@example.com or call 415-555-0199',
      tenantId: 'org-alpha'
    });

    expect(result.redactedQuery).not.toContain('jane.doe@example.com');
    expect(result.redactedQuery).not.toContain('415-555-0199');
    expect(received.embedInput).toBe(result.redactedQuery);
    expect(received.query).toBe(result.redactedQuery);
    expect(redactQueryPII('SSN 123-45-6789')).toBe('SSN [SSN]');
  });

  test('degrades gracefully when retriever throws', async () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const service = createRagService({
      retriever: async () => {
        throw new Error('vector store offline');
      }
    });

    const result = await service.retrieveContext({ query: 'box breathing' });
    expect(result.degraded).toBe(true);
    expect(result.chunks).toEqual([]);
    expect(result.citations).toEqual([]);
    expect(result.contextBlock).toBe('');
    warnSpy.mockRestore();
  });

  test('falls back to lexical search when Atlas is unavailable', async () => {
    const warning = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await seedStarterCorpus();
      const retriever = jest.fn(async (request) => {
        if (request.useAtlasVector) throw new Error('Atlas Search unavailable');
        return searchApprovedChunks(request);
      });
      const result = await createRagService({ retriever, useAtlasVector: true })
        .retrieveContext({ query: 'box breathing jane@example.test' });
      expect(retriever).toHaveBeenNthCalledWith(1, expect.objectContaining({ useAtlasVector: true, query: 'box breathing' }));
      expect(retriever).toHaveBeenCalledTimes(2);
      expect(result.degraded).toBe(true);
      expect(result.retrievalMode).toBe('lexical');
      expect(result.citations[0].documentId).toBe('breathing-box');
    } finally {
      warning.mockRestore();
    }
  });

  test('logs only outcome metadata and uses lexical search when vector excerpts exceed the budget', async () => {
    const chunk = { documentId: 'sample', title: 'Private title', source: 'https://example.test/private' };
    const service = createRagService({ useAtlasVector: true, maxContextChars: 150, retriever: async ({ useAtlasVector }) => [
      { ...chunk, text: useAtlasVector ? 'x'.repeat(500) : 'Example text' }
    ] });
    const result = await service.retrieveContext({ query: 'private query', tenantId: 'private-tenant' });
    expect(result).toMatchObject({ retrievalMode: 'lexical', degraded: false });
    expect(result.contextBlock.length).toBeLessThanOrEqual(150);
    expect(logger.info).toHaveBeenLastCalledWith('assistant.rag.retrieval', {
      requestedMode: 'atlas-vector', retrievalMode: 'lexical', outcome: 'matched',
      fallbackReason: 'vector-context-budget', degraded: false, scope: 'tenant',
      durationMs: expect.any(Number), sourceCount: 1, chunkCount: 1
    });
  });

  test('assistant-client omits unverified tenantId and forwards user _id in transport payload', () => {
    const payload = toTransportRequest(
      { message: 'Need breathing help' },
      { _id: '507f1f77bcf86cd799439011', tenantId: 'org-alpha' },
      { _id: '507f1f77bcf86cd799439012', role: 'patient', anonymousId: false }
    );
    expect(payload.session).toEqual({ _id: '507f1f77bcf86cd799439011' });
    expect(payload.user).toEqual({ _id: '507f1f77bcf86cd799439012', role: 'patient', anonymousId: false });

    const minimal = toTransportRequest(
      { message: 'Hello' },
      { _id: '507f1f77bcf86cd799439011' },
      { role: 'patient' }
    );
    expect(minimal.session).toEqual({ _id: '507f1f77bcf86cd799439011' });
    expect(minimal.user).toEqual({ role: 'patient', anonymousId: false });
  });

  test('aiChatbot.generateAIResponse attaches curated citations to response metadata', async () => {
    await seedStarterCorpus();
    mockCompletion.mockResolvedValueOnce({ choices: [{ message: { content: 'Try a gentle breath and count slowly.' } }] });
    const response = await aiChatbot.generateAIResponse(
      { message: 'How do I do box breathing for stress?' },
      { _id: 'rag-session-1', tenantId: 'global' },
      { _id: 'rag-user-1', role: 'patient' }
    );

    expect(response.content?.text).toBeTruthy();
    expect(Array.isArray(response.metadata?.citations)).toBe(true);
    expect(response.metadata.citations.some((c) => c.documentId === 'breathing-box')).toBe(true);

    mockCompletion.mockResolvedValueOnce({ choices: [] });
    const fallback = await aiChatbot.generateAIResponse(
      { message: 'How do I do box breathing for stress?' },
      { _id: 'rag-fallback' },
      { role: 'patient' }
    );
    expect(fallback.metadata.citations).toBeUndefined();
  });
});
