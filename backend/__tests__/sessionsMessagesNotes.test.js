const request = require('supertest');
const { setupEnv, connectTestDb, clearTestDb, closeTestDb } = require('./helpers/testDb');
setupEnv();
const { app } = require('../server');
const { User, Session, Message, Note } = require('../models');

const createAndLoginUser = async ({ username, email, role = 'patient', anonymousMode = false }) => {
  const user = new User({
    username,
    email,
    password: 'Password1',
    role,
    isOnline: true,
    preferences: { anonymousMode }
  });
  await user.save();

  const loginRes = await request(app)
    .post('/api/auth/login')
    .send({ email, password: 'Password1' });

  return { user, token: loginRes.body.token };
};

describe('Sessions, Messages & Notes Authorization and Schema Fixes', () => {
  beforeAll(async () => {
    await connectTestDb();
  });

  afterEach(async () => {
    await clearTestDb();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  test('GET /api/sessions/debug/all requires admin unconditionally even in non-production', async () => {
    const patient = await createAndLoginUser({ username: 'pat_dbg', email: 'pat_dbg@example.com' });
    const admin = await createAndLoginUser({ username: 'adm_dbg', email: 'adm_dbg@example.com', role: 'admin' });

    const forbidden = await request(app)
      .get('/api/sessions/debug/all')
      .set('Authorization', `Bearer ${patient.token}`);
    expect(forbidden.status).toBe(403);

    const ok = await request(app)
      .get('/api/sessions/debug/all')
      .set('Authorization', `Bearer ${admin.token}`);
    expect(ok.status).toBe(200);
  });

  test('GET /api/sessions/available prevents peers from viewing counselor/chatbot queues', async () => {
    const peer = await createAndLoginUser({ username: 'peer_q', email: 'peer_q@example.com', role: 'peer' });

    const blocked = await request(app)
      .get('/api/sessions/available?helperType=counselor')
      .set('Authorization', `Bearer ${peer.token}`);
    expect(blocked.status).toBe(403);

    const allowed = await request(app)
      .get('/api/sessions/available?helperType=peer')
      .set('Authorization', `Bearer ${peer.token}`);
    expect(allowed.status).toBe(200);
  });

  test('Concurrent POST /api/sessions/:sessionId/accept prevents session stealing (one 200, one 409)', async () => {
    const patient = await createAndLoginUser({ username: 'pat_race', email: 'pat_race@example.com' });
    const peer1 = await createAndLoginUser({ username: 'peer_1', email: 'peer_1@example.com', role: 'peer' });
    const peer2 = await createAndLoginUser({ username: 'peer_2', email: 'peer_2@example.com', role: 'peer' });

    const created = await request(app)
      .post('/api/sessions/create')
      .set('Authorization', `Bearer ${patient.token}`)
      .send({ helperType: 'peer', severity: 'moderate', title: 'Need peer support' });
    expect(created.status).toBe(201);
    const sessionId = created.body.session._id;

    // Queue endpoint works without session.toObject crash
    const queue = await request(app)
      .get('/api/sessions/queue/peer')
      .set('Authorization', `Bearer ${peer1.token}`);
    expect(queue.status).toBe(200);
    expect(queue.body.totalPending).toBe(1);

    const [res1, res2] = await Promise.all([
      request(app)
        .post(`/api/sessions/${sessionId}/accept`)
        .set('Authorization', `Bearer ${peer1.token}`)
        .send({}),
      request(app)
        .post(`/api/sessions/${sessionId}/accept`)
        .set('Authorization', `Bearer ${peer2.token}`)
        .send({})
    ]);

    const statuses = [res1.status, res2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);
  });

  test('Unassigned counselors cannot read/close other sessions; anonymous PII & sessionNotes are masked for patients', async () => {
    const pat = await createAndLoginUser({
      username: 'anon_patient_name',
      email: 'anon_patient@example.com',
      anonymousMode: true
    });
    const assignedCounselor = await createAndLoginUser({
      username: 'coun_assigned',
      email: 'coun_assigned@example.com',
      role: 'counselor'
    });
    const otherCounselor = await createAndLoginUser({
      username: 'coun_other',
      email: 'coun_other@example.com',
      role: 'counselor'
    });

    const session = new Session({
      patientId: pat.user._id,
      helperId: assignedCounselor.user._id,
      helperType: 'counselor',
      status: 'active',
      severity: 'moderate',
      title: 'Private counseling',
      sessionNotes: 'Internal clinician note'
    });
    await session.save();

    // Unassigned counselor blocked
    const otherRead = await request(app)
      .get(`/api/sessions/${session._id}`)
      .set('Authorization', `Bearer ${otherCounselor.token}`);
    expect(otherRead.status).toBe(403);

    // Assigned counselor sees anonymousId rather than real username
    const assignedRead = await request(app)
      .get(`/api/sessions/${session._id}`)
      .set('Authorization', `Bearer ${assignedCounselor.token}`);
    expect(assignedRead.status).toBe(200);
    expect(assignedRead.body.session.patientId.username).not.toBe('anon_patient_name');
    expect(assignedRead.body.session.sessionNotes).toBe('Internal clinician note');

    // Patient does NOT see counselor's sessionNotes
    const patientRead = await request(app)
      .get(`/api/sessions/${session._id}`)
      .set('Authorization', `Bearer ${pat.token}`);
    expect(patientRead.status).toBe(200);
    expect(patientRead.body.session.sessionNotes).toBeUndefined();

    // Helper cannot rate their own session on close (403), but can close without rating (200)
    const closeByHelperWithRating = await request(app)
      .post(`/api/sessions/${session._id}/close`)
      .set('Authorization', `Bearer ${assignedCounselor.token}`)
      .send({ rating: 5, feedback: 'Self five stars' });
    expect(closeByHelperWithRating.status).toBe(403);

    const closeByHelper = await request(app)
      .post(`/api/sessions/${session._id}/close`)
      .set('Authorization', `Bearer ${assignedCounselor.token}`)
      .send({ notes: 'Completed session safely' });
    expect(closeByHelper.status).toBe(200);
    expect(closeByHelper.body.session.rating).toBeUndefined();

    // Closed session cannot be closed again
    const reClose = await request(app)
      .post(`/api/sessions/${session._id}/close`)
      .set('Authorization', `Bearer ${pat.token}`)
      .send({});
    expect(reClose.status).toBe(400);
  });

  test('Messages routes work with canonical schemas and block react BOLA + cross-session replyTo IDOR', async () => {
    const pat1 = await createAndLoginUser({ username: 'msg_pat1', email: 'msg_pat1@example.com' });
    const pat2 = await createAndLoginUser({ username: 'msg_pat2', email: 'msg_pat2@example.com' });
    const helper = await createAndLoginUser({ username: 'msg_helper', email: 'msg_helper@example.com', role: 'peer' });

    const s1 = await new Session({
      patientId: pat1.user._id,
      helperId: helper.user._id,
      helperType: 'peer',
      status: 'active',
      severity: 'mild'
    }).save();

    const s2 = await new Session({
      patientId: pat2.user._id,
      helperId: helper.user._id,
      helperType: 'peer',
      status: 'active',
      severity: 'mild'
    }).save();

    const sendS1 = await request(app)
      .post('/api/messages')
      .set('Authorization', `Bearer ${pat1.token}`)
      .send({ sessionId: s1._id.toString(), message: 'Secret message in session 1' });
    expect(sendS1.status).toBe(201);
    const msgS1Id = sendS1.body.data._id;

    // Cross-session replyTo IDOR blocked
    const idorReply = await request(app)
      .post('/api/messages')
      .set('Authorization', `Bearer ${pat2.token}`)
      .send({
        sessionId: s2._id.toString(),
        message: 'Trying to leak session 1',
        replyTo: msgS1Id
      });
    expect(idorReply.status).toBe(400);

    // Non-participant reaction BOLA blocked
    const reactBola = await request(app)
      .post(`/api/messages/${msgS1Id}/react`)
      .set('Authorization', `Bearer ${pat2.token}`)
      .send({ emoji: '👍' });
    expect(reactBola.status).toBe(403);

    // Participant can react, read session messages, edit, check unread-count, and delete
    const reactOk = await request(app)
      .post(`/api/messages/${msgS1Id}/react`)
      .set('Authorization', `Bearer ${helper.token}`)
      .send({ emoji: '👍' });
    expect(reactOk.status).toBe(200);

    const unread = await request(app)
      .get('/api/messages/unread-count')
      .set('Authorization', `Bearer ${helper.token}`);
    expect(unread.status).toBe(200);
    expect(unread.body.unreadCount).toBe(1);

    const listS1 = await request(app)
      .get(`/api/messages/session/${s1._id}`)
      .set('Authorization', `Bearer ${helper.token}`);
    expect(listS1.status).toBe(200);
    expect(listS1.body.messages.length).toBe(1);

    const editOk = await request(app)
      .put(`/api/messages/${msgS1Id}`)
      .set('Authorization', `Bearer ${pat1.token}`)
      .send({ message: 'Edited message in session 1' });
    expect(editOk.status).toBe(200);
    expect(editOk.body.data.message).toBe('Edited message in session 1');

    const deleteOk = await request(app)
      .delete(`/api/messages/${msgS1Id}`)
      .set('Authorization', `Bearer ${pat1.token}`);
    expect(deleteOk.status).toBe(200);
  });

  test('Notes reject test-patient-id, enforce session ownership, and escape regex search safely', async () => {
    const pat1 = await createAndLoginUser({ username: 'note_pat1', email: 'note_pat1@example.com' });
    const pat2 = await createAndLoginUser({ username: 'note_pat2', email: 'note_pat2@example.com' });
    const counselor = await createAndLoginUser({ username: 'note_coun', email: 'note_coun@example.com', role: 'counselor' });

    const s2 = await new Session({
      patientId: pat2.user._id,
      helperId: counselor.user._id,
      helperType: 'counselor',
      status: 'active',
      severity: 'mild'
    }).save();

    // Hardcoded test-patient-id rejected
    const testIdRes = await request(app)
      .post('/api/notes')
      .set('Authorization', `Bearer ${counselor.token}`)
      .send({
        patient: 'test-patient-id',
        title: 'Test Note',
        content: 'Should fail'
      });
    expect(testIdRes.status).toBe(400);

    // Mismatched session belonging to pat2 rejected for pat1
    const mismatchRes = await request(app)
      .post('/api/notes')
      .set('Authorization', `Bearer ${counselor.token}`)
      .send({
        patient: pat1.user._id.toString(),
        session: s2._id.toString(),
        title: 'Mismatched',
        content: 'Session belongs to pat2'
      });
    expect(mismatchRes.status).toBe(400);

    // Malformed regex query does not crash with 500
    const redosSearch = await request(app)
      .get('/api/notes/search-patients?query=' + encodeURIComponent('([a-z]+)+['))
      .set('Authorization', `Bearer ${counselor.token}`);
    expect(redosSearch.status).toBe(200);

    // Valid note creation works
    const okNote = await request(app)
      .post('/api/notes')
      .set('Authorization', `Bearer ${counselor.token}`)
      .send({
        patient: pat2.user._id.toString(),
        session: s2._id.toString(),
        title: 'Session Progress',
        content: 'Patient responding well to CBT grounding.'
      });
    expect(okNote.status).toBe(201);
  });
});
