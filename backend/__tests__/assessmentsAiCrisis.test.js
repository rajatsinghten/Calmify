const request = require('supertest');
const { setupEnv, connectTestDb, clearTestDb, closeTestDb } = require('./helpers/testDb');
setupEnv();
const { app } = require('../server');
const { User, Session, CrisisAlert, Questionnaire, AIChat } = require('../models');
const crisisDetection = require('../utils/crisisDetection');

const createAndLoginUser = async ({ username, email, role = 'patient' }) => {
  const user = new User({
    username,
    email,
    password: 'Password1',
    role,
    isOnline: true
  });
  await user.save();

  const loginRes = await request(app)
    .post('/api/auth/login')
    .send({ email, password: 'Password1' });

  return { user, token: loginRes.body.token };
};

const makeQuestions = (count, value) =>
  Array.from({ length: count }, (_, idx) => ({
    questionNumber: idx + 1,
    questionText: `Question ${idx + 1}`,
    selectedValue: value,
    selectedText: `Option ${value}`
  }));

describe('Assessments, Questionnaires, AI/Chatbot & Crisis/Urgent Fixes', () => {
  beforeAll(async () => {
    await connectTestDb();
  });

  afterEach(async () => {
    await clearTestDb();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  test('POST /api/assessment/submit ignores forged client scores, flags PHQ-9 Q9, and blocks deleting flagged assessments', async () => {
    const patient = await createAndLoginUser({ username: 'assess_pat', email: 'assess_pat@example.com' });

    // Incomplete questions rejected
    const incomplete = await request(app)
      .post('/api/assessment/submit')
      .set('Authorization', `Bearer ${patient.token}`)
      .send({
        questionnaires: {
          'GAD-7': { questions: [] },
          'PHQ-9': { questions: makeQuestions(9, 0) },
          'GHQ-12': { questions: makeQuestions(12, 0) }
        },
        functionalImpact: { selectedValue: 0 },
        overallResults: {}
      });
    expect(incomplete.status).toBe(400);

    // Forged minimal scores with severe symptoms & Q9 = 3
    const submitted = await request(app)
      .post('/api/assessment/submit')
      .set('Authorization', `Bearer ${patient.token}`)
      .send({
        questionnaires: {
          'GAD-7': {
            questions: makeQuestions(7, 3),
            totalScore: 0,
            maxPossibleScore: 21,
            severityLevel: { level: 'Minimal' }
          },
          'PHQ-9': {
            questions: makeQuestions(9, 3),
            totalScore: 0,
            maxPossibleScore: 27,
            severityLevel: { level: 'Minimal' }
          },
          'GHQ-12': {
            questions: makeQuestions(12, 3),
            totalScore: 0,
            maxPossibleScore: 36,
            severityLevel: { level: 'Low distress' }
          }
        },
        functionalImpact: { selectedValue: 3 },
        overallResults: {
          overallSeverity: 'minimal',
          recommendations: ['Forged advice'],
          riskFlags: []
        },
        timeToComplete: -500
      });

    expect(submitted.status).toBe(201);
    const savedAssessment = submitted.body.data.assessment;
    expect(savedAssessment.overallResults.overallSeverity).toBe('severe');
    expect(savedAssessment.overallResults.recommendations).not.toContain('Forged advice');
    expect(savedAssessment.overallResults.riskFlags.some(f => f.type === 'suicidal_ideation')).toBe(true);
    expect(savedAssessment.flaggedForReview).toBe(true);
    expect(savedAssessment.timeToComplete).toBeGreaterThanOrEqual(0);

    // Patient cannot delete/abandon completed flagged assessment
    const del = await request(app)
      .delete(`/api/assessment/${savedAssessment.sessionId}`)
      .set('Authorization', `Bearer ${patient.token}`);
    expect(del.status).toBe(403);
  });

  test('Questionnaires hide inactive from non-admins and block invalid scoringRules update', async () => {
    const patient = await createAndLoginUser({ username: 'q_pat', email: 'q_pat@example.com' });
    const admin = await createAndLoginUser({ username: 'q_adm', email: 'q_adm@example.com', role: 'admin' });

    const q = await new Questionnaire({
      name: 'Retired PHQ-9',
      type: 'PHQ-9',
      description: 'Inactive test questionnaire',
      instructions: 'Answer all items carefully.',
      isActive: false,
      maxScore: 6,
      questions: [
        {
          questionNumber: 1,
          questionText: 'Item 1 question text',
          options: [
            { text: 'None', value: 0 },
            { text: 'All', value: 3 }
          ]
        },
        {
          questionNumber: 2,
          questionText: 'Item 2 question text',
          options: [
            { text: 'None', value: 0 },
            { text: 'All', value: 3 }
          ]
        }
      ],
      scoringRules: [
        { minScore: 0, maxScore: 3, level: 'minimal', description: 'Minimal' },
        { minScore: 4, maxScore: 6, level: 'moderate', description: 'Moderate' }
      ],
      createdBy: admin.user._id
    }).save();

    const patList = await request(app)
      .get('/api/questionnaires?includeInactive=true')
      .set('Authorization', `Bearer ${patient.token}`);
    expect(patList.status).toBe(200);
    expect(patList.body.data.questionnaires.length).toBe(0);

    const admList = await request(app)
      .get('/api/questionnaires?includeInactive=true')
      .set('Authorization', `Bearer ${admin.token}`);
    expect(admList.status).toBe(200);
    expect(admList.body.data.questionnaires.length).toBe(1);

    const badUpdate = await request(app)
      .put(`/api/questionnaires/${q._id}`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ maxScore: 0 });
    expect(badUpdate.status).toBe(400);
  });

  test('Responses flow computes timeToComplete, preserves risk flags, and creates CrisisAlert on suicidal ideation', async () => {
    const patient = await createAndLoginUser({ username: 'resp_pat', email: 'resp_pat@example.com' });
    const admin = await createAndLoginUser({ username: 'resp_adm', email: 'resp_adm@example.com', role: 'admin' });

    const phq9 = await new Questionnaire({
      name: 'PHQ-9 Test',
      type: 'PHQ-9',
      description: 'Standard depression screener',
      instructions: 'Over the last 2 weeks, how often have you been bothered?',
      isActive: true,
      maxScore: 27,
      questions: Array.from({ length: 9 }, (_, i) => ({
        questionNumber: i + 1,
        questionText: `PHQ-9 Question ${i + 1}`,
        options: [
          { text: 'Not at all', value: 0 },
          { text: 'Several days', value: 1 },
          { text: 'More than half the days', value: 2 },
          { text: 'Nearly every day', value: 3 }
        ]
      })),
      scoringRules: [
        { minScore: 0, maxScore: 4, level: 'minimal', description: 'Minimal' },
        { minScore: 5, maxScore: 9, level: 'mild', description: 'Mild' },
        { minScore: 10, maxScore: 14, level: 'moderate', description: 'Moderate' },
        { minScore: 15, maxScore: 19, level: 'moderately_severe', description: 'Moderately severe' },
        { minScore: 20, maxScore: 27, level: 'severe', description: 'Severe' }
      ],
      createdBy: admin.user._id
    }).save();

    const started = await request(app)
      .post('/api/responses/start')
      .set('Authorization', `Bearer ${patient.token}`)
      .send({ questionnaireId: phq9._id.toString(), questionnaireType: 'PHQ-9' });
    expect(started.status).toBe(201);
    const sessionId = started.body.data.sessionId;

    // Submit answers 1..8 as 0, and item 9 (suicidal ideation) as 3
    for (let i = 0; i < 9; i++) {
      const val = i === 8 ? 3 : 0;
      const q = phq9.questions[i];
      const ansRes = await request(app)
        .post('/api/responses/submit-answer')
        .set('Authorization', `Bearer ${patient.token}`)
        .send({
          sessionId,
          questionNumber: q.questionNumber,
          questionId: q._id.toString(),
          selectedValue: val,
          selectedText: q.options[val].text
        });
      expect(ansRes.status).toBe(200);
    }

    const completed = await request(app)
      .post('/api/responses/complete')
      .set('Authorization', `Bearer ${patient.token}`)
      .send({ sessionId });
    expect(completed.status).toBe(200);
    expect(completed.body.data.response.timeToComplete).toBeGreaterThanOrEqual(0);
    const siFlag = completed.body.data.response.result.riskFlags.find(f => f.type === 'suicidal_ideation');
    expect(siFlag).toBeDefined();
    expect(siFlag.severity).toBe('critical');

    const alerts = await CrisisAlert.find({ user: patient.user._id });
    expect(alerts.length).toBeGreaterThanOrEqual(1);
  });

  test('Chatbot message triggers crisis detection, returns real AI fallback (not error), and rejects closed sessions', async () => {
    const patient = await createAndLoginUser({ username: 'bot_pat', email: 'bot_pat@example.com' });
    await createAndLoginUser({ username: 'bot_coun', email: 'bot_coun@example.com', role: 'counselor' });

    const session = await new Session({
      patientId: patient.user._id,
      helperType: 'chatbot',
      status: 'active',
      severity: 'mild'
    }).save();

    const botRes = await request(app)
      .post('/api/chatbot/message')
      .set('Authorization', `Bearer ${patient.token}`)
      .send({
        sessionId: session._id.toString(),
        message: 'I feel hopeless and want to kill myself tonight'
      });
    expect(botRes.status).toBe(200);
    expect(botRes.body.patientMessage.crisisDetected).toBe(true);
    expect(botRes.body.botResponse.intent).not.toBe('error');
    expect(botRes.body.crisisAlert).toBeTruthy();

    // Closed session rejected
    session.status = 'closed';
    await session.save();
    const closedRes = await request(app)
      .post('/api/chatbot/message')
      .set('Authorization', `Bearer ${patient.token}`)
      .send({ sessionId: session._id.toString(), message: 'Hello?' });
    expect(closedRes.status).toBe(400);
  });

  test('Chatbot /assess validates array length/range and detects PHQ-9 Item 9 crisis even with score=3', async () => {
    const patient = await createAndLoginUser({ username: 'bot_assess', email: 'bot_assess@example.com' });

    const badLen = await request(app)
      .post('/api/chatbot/assess')
      .set('Authorization', `Bearer ${patient.token}`)
      .send({ assessmentType: 'PHQ-9', responses: [0, 1] });
    expect(badLen.status).toBe(400);

    const q9Crisis = await request(app)
      .post('/api/chatbot/assess')
      .set('Authorization', `Bearer ${patient.token}`)
      .send({ assessmentType: 'PHQ-9', responses: [0, 0, 0, 0, 0, 0, 0, 0, 3] });
    expect(q9Crisis.status).toBe(200);
    expect(q9Crisis.body.assessment.suicidalIdeationDetected).toBe(true);
    expect(q9Crisis.body.crisisAlert).toBeTruthy();
    expect(q9Crisis.body.assessment.recommendations.join(' ')).toMatch(/988/);
  });

  test('POST /api/ai/chat creates CrisisAlert + critical counselor session and createNewChat deactivates old chats', async () => {
    const patient = await createAndLoginUser({ username: 'ai_pat', email: 'ai_pat@example.com' });

    const chat1 = await request(app)
      .post('/api/ai/chat')
      .set('Authorization', `Bearer ${patient.token}`)
      .send({ message: 'I want to end my life right now' });
    expect(chat1.status).toBe(200);
    expect(chat1.body.data.crisisDetected).toBe(true);

    const alerts = await CrisisAlert.find({ user: patient.user._id });
    expect(alerts.length).toBe(1);
    const counselorSession = await Session.findOne({ patientId: patient.user._id, helperType: 'counselor' });
    expect(counselorSession).toBeTruthy();
    expect(counselorSession.severity).toBe('critical');

    const newChat = await request(app)
      .post('/api/ai/chats/new')
      .set('Authorization', `Bearer ${patient.token}`)
      .send({ title: 'Fresh Chat' });
    expect([200, 201]).toContain(newChat.status);

    const activeChats = await AIChat.find({ userId: patient.user._id, isActive: true });
    expect(activeChats.length).toBe(1);
  });

  test('crisisDetection avoids benign substring false positives and catches obfuscated self-harm', () => {
    const spills = crisisDetection.analyzeMessageForCrisis('I had coffee spills on my desk today');
    expect(spills.isCrisis).toBe(false);

    const scared = crisisDetection.analyzeMessageForCrisis('I am a bit scared about my exam tomorrow');
    expect(scared.isCrisis).toBe(false);

    const obfuscated = crisisDetection.analyzeMessageForCrisis('I want to k1ll\u200B myself');
    expect(obfuscated.isCrisis).toBe(true);
    expect(['high', 'critical']).toContain(obfuscated.severity);
  });

  test('Urgent escalate/alert/responders/active and admin analytics work without crashes or sorting bugs', async () => {
    const patient = await createAndLoginUser({ username: 'urg_pat', email: 'urg_pat@example.com' });
    const counselor = await createAndLoginUser({ username: 'urg_coun', email: 'urg_coun@example.com', role: 'counselor' });
    const offlineCoun = new User({
      username: 'urg_off',
      email: 'urg_off@example.com',
      password: 'Password1',
      role: 'counselor',
      isOnline: false
    });
    await offlineCoun.save();
    const admin = await createAndLoginUser({ username: 'urg_adm', email: 'urg_adm@example.com', role: 'admin' });

    const session = await new Session({
      patientId: patient.user._id,
      helperType: 'peer',
      status: 'active',
      severity: 'mild'
    }).save();

    // Escalate works without session.escalationHistory crash, and does not force helperId
    const esc = await request(app)
      .post('/api/urgent/escalate')
      .set('Authorization', `Bearer ${patient.token}`)
      .send({
        sessionId: session._id.toString(),
        newSeverity: 'severe',
        targetHelperType: 'counselor',
        requestedCounselorId: counselor.user._id.toString(),
        reason: 'Symptoms worsening'
      });
    expect(esc.status).toBe(200);
    const updatedSession = await Session.findById(session._id);
    expect(updatedSession.helperId).toBeNull();
    expect(updatedSession.metadata.requestedCounselorId.toString()).toBe(counselor.user._id.toString());

    // Downgrade rejected for patient
    const downgrade = await request(app)
      .post('/api/urgent/escalate')
      .set('Authorization', `Bearer ${patient.token}`)
      .send({
        sessionId: session._id.toString(),
        newSeverity: 'mild',
        reason: 'Trying to downgrade'
      });
    expect(downgrade.status).toBe(400);

    // Urgent alert + cooldown check
    const alert1 = await request(app)
      .post('/api/urgent/alert')
      .set('Authorization', `Bearer ${patient.token}`)
      .send({ sessionId: session._id.toString(), severity: 'high', description: 'Urgent help needed' });
    expect(alert1.status).toBe(201);

    const alert2 = await request(app)
      .post('/api/urgent/alert')
      .set('Authorization', `Bearer ${patient.token}`)
      .send({ sessionId: session._id.toString(), severity: 'critical', description: 'Spam alert' });
    expect(alert2.status).toBe(429);

    // Create a critical alert from admin to verify numeric severity sort (critical before high)
    await new CrisisAlert({
      user: patient.user._id,
      type: 'user-report',
      severity: 'critical',
      status: 'pending',
      triggerContent: { text: 'Immediate critical alert' }
    }).save();

    const activeAlerts = await request(app)
      .get('/api/urgent/active')
      .set('Authorization', `Bearer ${counselor.token}`);
    expect(activeAlerts.status).toBe(200);
    expect(activeAlerts.body.alerts[0].severity).toBe('critical');
    expect(activeAlerts.body.alerts[1].severity).toBe('high');

    // includeOffline=false filters out offline counselor
    const onlineOnly = await request(app)
      .get('/api/urgent/responders?includeOffline=false')
      .set('Authorization', `Bearer ${counselor.token}`);
    expect(onlineOnly.status).toBe(200);
    expect(onlineOnly.body.responders.every(r => r.isOnline === true)).toBe(true);

    // Admin analytics endpoints run cleanly
    const overview = await request(app)
      .get('/api/admin/analytics/overview')
      .set('Authorization', `Bearer ${admin.token}`);
    expect(overview.status).toBe(200);

    const crisisAnalytics = await request(app)
      .get('/api/admin/analytics/crisis')
      .set('Authorization', `Bearer ${admin.token}`);
    expect(crisisAnalytics.status).toBe(200);
  });
});
