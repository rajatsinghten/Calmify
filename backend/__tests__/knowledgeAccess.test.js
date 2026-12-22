const request = require('supertest');
const mongoose = require('mongoose');
const { setupEnv, connectTestDb, clearTestDb, closeTestDb } = require('./helpers/testDb');
const { User, AIChat } = require('../models');
const { generateAccessToken } = require('../utils/jwt');
const { KnowledgeDraft } = require('../infrastructure/rag/knowledgeGovernance');

setupEnv();
const { app } = require('../server');

const org = '/api/v1/knowledge/org-alpha';
const document = {
  documentId: 'review-demo', version: '1.0.0', title: 'Synthetic review demo',
  source: 'https://example.test/reference', category: 'grounding',
  content: 'Synthetic material for a disposable database.'
};

async function account(username, role = 'patient') {
  const user = await User.create({ username, password: 'Password1', email: username + '@example.test', role });
  return { id: String(user._id), token: 'Bearer ' + generateAccessToken(user) };
}

function grant(admin, user, role, active = true, tenant = 'org-alpha') {
  return request(app).put(`/api/v1/knowledge/${tenant}/members/${user.id}`)
    .set('Authorization', admin.token).send({ role, active });
}

beforeAll(connectTestDb);
afterEach(clearTestDb);
afterAll(closeTestDb);

test('review uses authenticated actors and current tenant-specific reviewer grants', async () => {
  const admin = await account('knowledge_admin', 'admin');
  const author = await account('knowledge_author');
  const reviewer = await account('knowledge_reviewer');
  const publish = org + '/drafts/review-demo/1.0.0/publish';

  expect((await request(app).get(org + '/drafts')).status).toBe(401);
  expect((await grant(author, author, 'reviewer')).status).toBe(403);
  expect((await grant(admin, author, 'author')).status).toBe(200);
  expect((await grant(admin, reviewer, 'reviewer', true, 'org-beta')).status).toBe(200);
  expect((await request(app).post(org + '/drafts').set('Authorization', author.token)
    .send({ ...document, tenantId: 'org-beta', submittedBy: reviewer.id })).status).toBe(201);
  expect((await KnowledgeDraft.findOne({ documentId: document.documentId }).lean()))
    .toMatchObject({ tenantId: 'org-alpha', submittedBy: author.id });
  expect((await request(app).get(org + '/drafts/review-demo/1.0.0').set('Authorization', reviewer.token)).status).toBe(403);
  expect((await request(app).post(publish).set('Authorization', admin.token).send({})).status).toBe(403);
  expect((await grant(admin, author, 'reviewer')).status).toBe(200);
  expect((await request(app).post(publish).set('Authorization', author.token).send({ reviewedBy: reviewer.id })).status).toBe(400);
  expect((await grant(admin, reviewer, 'reviewer')).status).toBe(200);
  expect((await request(app).get(org + '/drafts/review-demo/1.0.0').set('Authorization', reviewer.token)).body.content).toBe(document.content);
  expect((await request(app).post(publish).set('Authorization', reviewer.token).send({})).status).toBe(200);
  expect((await grant(admin, reviewer, 'reviewer', false)).status).toBe(200);
  expect((await request(app).post(org + '/documents/review-demo/1.0.0/revoke').set('Authorization', reviewer.token).send({})).status).toBe(403);
});

test('chat conversations are isolated by verified scope and revocation applies to existing tokens', async () => {
  const admin = await account('scope_admin', 'admin');
  const member = await account('scope_member');
  const anotherMember = await account('scope_other');
  const api = '/api/v1/ai';
  const memberships = () => request(app).get('/api/v1/knowledge/memberships').set('Authorization', member.token);
  const create = tenant => {
    const call = request(app).post(api + '/chats/new').set('Authorization', member.token);
    return (tenant ? call.set('X-Knowledge-Tenant', tenant) : call).send({ title: 'Example' });
  };
  expect((await create('org-alpha')).status).toBe(403);
  expect((await grant(admin, member, 'member')).status).toBe(200);
  expect((await grant(admin, anotherMember, 'reviewer', true, 'org-beta')).status).toBe(200);
  const discovered = await memberships();
  expect(discovered.headers['cache-control']).toBe('private, no-store');
  expect(discovered.body.memberships).toEqual([{ tenantId: 'org-alpha', role: 'member' }]);
  const publicChat = await create();
  const privateChat = await create('org-alpha');
  expect(privateChat.status).toBe(200);
  expect((await AIChat.findById(publicChat.body.data.id)).isActive).toBe(true);
  const id = privateChat.body.data.id;
  const get = () => request(app).get(api + '/chats/' + id).set('Authorization', member.token);
  expect((await get()).status).toBe(404);
  expect((await get().set('X-Knowledge-Tenant', 'org-alpha')).status).toBe(200);
  const legacy = await AIChat.collection.insertOne({ userId: new mongoose.Types.ObjectId(member.id), title: 'Legacy', messages: [] });
  expect((await request(app).get(api + '/chats/' + legacy.insertedId).set('Authorization', member.token)).status).toBe(200);
  expect((await grant(admin, member, 'member', false)).status).toBe(200);
  const revoked = await get().set('X-Knowledge-Tenant', 'org-alpha');
  expect(revoked.status).toBe(403);
  expect(revoked.body.code).toBe('KNOWLEDGE_TENANT_ACCESS_DENIED');
  expect((await memberships()).body.memberships).toEqual([]);
});
