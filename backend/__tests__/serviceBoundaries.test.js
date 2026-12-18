const http = require('node:http');
const crypto = require('node:crypto');
const express = require('express');
const request = require('supertest');
const { connectTestDb, clearTestDb, closeTestDb } = require('./helpers/testDb');
const { User, Session, Message, CrisisAlert } = require('../models');
const { createServiceProxy } = require('../http/service-proxy');
const { createInternalAssistantRouter } = require('../http/internal-assistant');
const { createAssistantClient, AssistantRemoteError } = require('../infrastructure/assistant-client');
const { EventOutbox, enqueue } = require('../infrastructure/events/outbox');
const { EventWorker } = require('../infrastructure/events/worker');
const crisisDetection = require('../utils/crisisDetection');
const jwt = require('../utils/jwt');
const { createApp } = require('../http/app');
const { mountRoutes } = require('../http/routes');

function listenServer(server) {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve(server.address().port);
    });
  });
}

function closeServer(server) {
  return new Promise((resolve) => server.close(resolve));
}

describe('Service Boundaries, Outbox, and Crisis Deduplication', () => {
  beforeAll(async () => {
    await connectTestDb();
  });

  afterEach(async () => {
    await clearTestDb();
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  test('service proxy returns 503 when upstream service is unavailable', async () => {
    const deadServer = http.createServer();
    const deadPort = await listenServer(deadServer);
    await closeServer(deadServer);

    const proxy = createServiceProxy({ SAFETY_SERVICE_URL: `http://127.0.0.1:${deadPort}` });
    const app = createApp({ isReady: () => true, beforeRoutes: proxy.middleware });

    const res = await request(app).get('/api/crisis');
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: 'Service temporarily unavailable' });
  });

  test('internal assistant router enforces bearer auth, request validation, and returns reply', async () => {
    const token = crypto.randomBytes(24).toString('hex');
    const app = express();
    app.use(express.json());
    app.use(createInternalAssistantRouter({
      token,
      generateAIResponse: async (msg) => ({ content: { text: `Echo: ${msg.message}` } })
    }));

    const noToken = await request(app).post('/internal/v1/realtime-response').send({});
    expect(noToken.status).toBe(401);

    const badToken = await request(app)
      .post('/internal/v1/realtime-response')
      .set('Authorization', 'Bearer wrong-token')
      .send({});
    expect(badToken.status).toBe(401);

    const badBody = await request(app)
      .post('/internal/v1/realtime-response')
      .set('Authorization', `Bearer ${token}`)
      .send({ message: {} });
    expect(badBody.status).toBe(400);

    const valid = await request(app)
      .post('/internal/v1/realtime-response')
      .set('Authorization', `Bearer ${token}`)
      .send({
        message: { message: 'hello' },
        session: { _id: '507f1f77bcf86cd799439011' },
        user: { role: 'patient', anonymousId: false }
      });
    expect(valid.status).toBe(200);
    expect(valid.body).toEqual({ content: { text: 'Echo: hello' } });
  });

  test('assistant client throws AssistantRemoteError on timeout', async () => {
    const token = crypto.randomBytes(24).toString('hex');
    let timer;
    const slowServer = http.createServer((_req, res) => {
      timer = setTimeout(() => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ content: { text: 'late' } }));
      }, 400);
    });
    const port = await listenServer(slowServer);

    try {
      const client = createAssistantClient({
        env: {
          ASSISTANT_REALTIME_URL: `http://127.0.0.1:${port}`,
          ASSISTANT_INTERNAL_TOKEN: token,
          ASSISTANT_REQUEST_TIMEOUT_MS: '120'
        },
        localGenerator: async () => ({ content: { text: 'local' } })
      });

      await expect(
        client.generate({ message: 'ping' }, { _id: 's1' }, { role: 'patient' })
      ).rejects.toThrow(AssistantRemoteError);
    } finally {
      clearTimeout(timer);
      await closeServer(slowServer);
    }
  });

  test('outbox enqueue is idempotent and worker retries failures and reclaims expired leases', async () => {
    const dedupeKey = 'crisis-notification:test-1';
    const first = await enqueue({ type: 'test.event', dedupeKey, payload: { id: 1 }, maxAttempts: 3 });
    const duplicate = await enqueue({ type: 'test.event', dedupeKey, payload: { id: 2 }, maxAttempts: 3 });

    expect(first.inserted).toBe(true);
    expect(duplicate.inserted).toBe(false);
    expect(duplicate.event.eventId).toBe(first.event.eventId);

    const logger = { warn: jest.fn(), error: jest.fn() };
    const failingWorker = new EventWorker({
      handlers: {
        'test.event': async () => {
          throw new Error('simulated transient outage');
        }
      },
      logger
    });
    await failingWorker.processNext();

    const afterFailure = await EventOutbox.findOne({ dedupeKey }).lean();
    expect(afterFailure.status).toBe('pending');
    expect(afterFailure.attempts).toBe(1);
    expect(afterFailure.lastError).toContain('simulated transient outage');

    // Simulate expired processing lease
    const leaseKey = 'crisis-notification:expired-lease';
    await EventOutbox.create({
      eventId: crypto.randomUUID(),
      dedupeKey: leaseKey,
      type: 'test.lease',
      payload: { ok: true },
      status: 'processing',
      attempts: 1,
      maxAttempts: 3,
      availableAt: new Date(Date.now() - 5000),
      leaseUntil: new Date(Date.now() - 1000),
      leaseId: 'stale-lease'
    });

    const recovered = [];
    const recoveryWorker = new EventWorker({
      handlers: {
        'test.lease': async (payload) => {
          recovered.push(payload);
        }
      },
      logger
    });
    await recoveryWorker.processNext();

    const afterLease = await EventOutbox.findOne({ dedupeKey: leaseKey }).lean();
    expect(recovered).toEqual([{ ok: true }]);
    expect(afterLease.status).toBe('delivered');
    expect(afterLease.attempts).toBe(2);
  });

  test('POST /api/urgent/alert creates only one system message on an open session', async () => {
    const patient = await User.create({
      username: 'urgent_patient',
      email: 'urgent_patient@test.local',
      password: 'Password!123',
      role: 'patient',
      isActive: true
    });
    const session = await Session.create({
      patientId: patient._id,
      helperType: 'chatbot',
      status: 'active',
      severity: 'mild',
      title: 'Test session'
    });
    const token = jwt.generateAccessToken(patient);

    const app = createApp({ isReady: () => true, mountApiRoutes: mountRoutes });
    const res = await request(app)
      .post('/api/urgent/alert')
      .set('Authorization', `Bearer ${token}`)
      .send({
        sessionId: String(session._id),
        severity: 'critical',
        description: 'Synthetic crisis alert'
      });

    expect(res.status).toBe(201);
    const alertCount = await CrisisAlert.countDocuments({ session: session._id });
    const systemMessages = await Message.find({ sessionId: session._id, senderRole: 'system' }).lean();
    expect(alertCount).toBe(1);
    expect(systemMessages).toHaveLength(1);
  });

  test('POST /api/chatbot/assess delegates PHQ-9 Item 9 alert emission to sendEmergencyNotifications without duplicate emit', async () => {
    const patient = await User.create({
      username: 'phq_patient',
      email: 'phq_patient@test.local',
      password: 'Password!123',
      role: 'patient',
      isActive: true
    });
    const token = jwt.generateAccessToken(patient);

    const roomEmit = jest.fn();
    const fakeIo = { to: jest.fn(() => ({ emit: roomEmit })) };
    const sendSpy = jest.spyOn(crisisDetection, 'sendEmergencyNotifications').mockResolvedValue(true);

    const app = createApp({ isReady: () => true, mountApiRoutes: mountRoutes });
    app.set('io', fakeIo);

    const res = await request(app)
      .post('/api/chatbot/assess')
      .set('Authorization', `Bearer ${token}`)
      .send({
        assessmentType: 'PHQ-9',
        responses: [1, 1, 1, 1, 1, 1, 1, 1, 2]
      });

    expect(res.status).toBe(200);
    expect(res.body.assessment.suicidalIdeationDetected).toBe(true);
    expect(sendSpy).toHaveBeenCalledTimes(1);
    expect(sendSpy.mock.calls[0][1]).toBe(fakeIo);
    expect(fakeIo.to).not.toHaveBeenCalledWith('crisis_responders');
    expect(roomEmit).not.toHaveBeenCalled();
  });
});
