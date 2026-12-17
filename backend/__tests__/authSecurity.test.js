const request = require('supertest');
const { connectTestDb, clearTestDb, closeTestDb } = require('./helpers/testDb');
const { app } = require('../server');
const { User } = require('../models');
const security = require('../utils/security');
const { allowAnonymous } = require('../middleware/auth');

describe('Auth, JWT, Rate-Limiting & Security Fixes', () => {
  beforeAll(async () => {
    await connectTestDb();
  });

  afterEach(async () => {
    await clearTestDb();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  test('Self-registration rejects peer/counselor/admin roles and allows patient only', async () => {
    for (const role of ['peer', 'counselor', 'admin']) {
      const res = await request(app)
        .post('/api/auth/register')
        .send({
          username: `user_${role}`,
          email: `${role}@example.com`,
          password: 'Password1',
          role
        });
      expect(res.status).toBe(400);
    }

    const ok = await request(app)
      .post('/api/auth/register')
      .send({
        username: 'patient_one',
        email: 'patient1@example.com',
        password: 'Password1',
        role: 'patient'
      });
    expect(ok.status).toBe(201);
    expect(ok.body.role).toBe('patient');
    expect(ok.body.token).toBeTruthy();
    expect(ok.body.refreshToken).toBeTruthy();
  });

  test('POST /api/auth/register-admin works for admin and rejects non-admins', async () => {
    const admin = new User({
      username: 'rootadmin',
      email: 'rootadmin@example.com',
      password: 'Password1',
      role: 'admin'
    });
    await admin.save();

    const patient = new User({
      username: 'normaluser',
      email: 'normaluser@example.com',
      password: 'Password1',
      role: 'patient'
    });
    await patient.save();

    const adminLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'rootadmin@example.com', password: 'Password1' });
    expect(adminLogin.status).toBe(200);

    const patientLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'normaluser@example.com', password: 'Password1' });
    expect(patientLogin.status).toBe(200);

    // Patient rejected with 403
    const forbidden = await request(app)
      .post('/api/auth/register-admin')
      .set('Authorization', `Bearer ${patientLogin.body.token}`)
      .send({
        username: 'newcounselor',
        email: 'newcounselor@example.com',
        password: 'Password1',
        role: 'counselor'
      });
    expect(forbidden.status).toBe(403);

    // Admin can register both counselor and admin
    const createdCounselor = await request(app)
      .post('/api/auth/register-admin')
      .set('Authorization', `Bearer ${adminLogin.body.token}`)
      .send({
        username: 'newcounselor',
        email: 'newcounselor@example.com',
        password: 'Password1',
        role: 'counselor'
      });
    expect(createdCounselor.status).toBe(201);
    expect(createdCounselor.body.data.user.role).toBe('counselor');

    const createdAdmin = await request(app)
      .post('/api/auth/register-admin')
      .set('Authorization', `Bearer ${adminLogin.body.token}`)
      .send({
        username: 'newadmin2',
        email: 'newadmin2@example.com',
        password: 'Password1',
        role: 'admin'
      });
    expect(createdAdmin.status).toBe(201);
    expect(createdAdmin.body.data.user.role).toBe('admin');
  });

  test('Login rejects non-string password ($ne object) with 400 and gives uniform 401 for inactive accounts', async () => {
    const user = new User({
      username: 'inactive_u',
      email: 'inactive@example.com',
      password: 'Password1',
      role: 'patient',
      isActive: false
    });
    await user.save();

    const nosqlRes = await request(app)
      .post('/api/auth/login')
      .send({ email: 'inactive@example.com', password: { $ne: null } });
    expect(nosqlRes.status).toBe(400);

    const wrongPwd = await request(app)
      .post('/api/auth/login')
      .send({ email: 'inactive@example.com', password: 'WrongPassword1' });
    const rightPwdInactive = await request(app)
      .post('/api/auth/login')
      .send({ email: 'inactive@example.com', password: 'Password1' });

    expect(wrongPwd.status).toBe(401);
    expect(rightPwdInactive.status).toBe(401);
    expect(rightPwdInactive.body.error).toBe(wrongPwd.body.error);
  });

  test('Refresh tokens cannot be used as access tokens, rotate on refresh, and revoke on logout', async () => {
    const reg = await request(app)
      .post('/api/auth/register')
      .send({
        username: 'tokentester',
        email: 'tokentester@example.com',
        password: 'Password1'
      });
    const { token, refreshToken } = reg.body;

    // Refresh token rejected on protected routes
    const asAccess = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${refreshToken}`);
    expect(asAccess.status).toBe(401);

    // Access token rejected on /refresh
    const accessAsRefresh = await request(app)
      .post('/api/auth/refresh')
      .send({ refreshToken: token });
    expect(accessAsRefresh.status).toBe(401);

    // Valid refresh rotates tokens
    const refreshed = await request(app)
      .post('/api/auth/refresh')
      .send({ refreshToken });
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.token).toBeTruthy();
    expect(refreshed.body.refreshToken).toBeTruthy();
    expect(refreshed.body.refreshToken).not.toBe(refreshToken);

    // Reusing old refresh token fails and revokes session
    const replay = await request(app)
      .post('/api/auth/refresh')
      .send({ refreshToken });
    expect(replay.status).toBe(401);

    // Re-login and logout revokes both access and refresh tokens
    const login2 = await request(app)
      .post('/api/auth/login')
      .send({ email: 'tokentester@example.com', password: 'Password1' });
    expect(login2.status).toBe(200);

    const logout = await request(app)
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${login2.body.token}`);
    expect(logout.status).toBe(200);

    const afterLogoutMe = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${login2.body.token}`);
    expect(afterLogoutMe.status).toBe(401);

    const afterLogoutRefresh = await request(app)
      .post('/api/auth/refresh')
      .send({ refreshToken: login2.body.refreshToken });
    expect(afterLogoutRefresh.status).toBe(401);
  });

  test('Profile update blocks unsafe avatar URLs and non-patient anonymousMode', async () => {
    const counselor = new User({
      username: 'counselor_prof',
      email: 'counselor_prof@example.com',
      password: 'Password1',
      role: 'counselor'
    });
    await counselor.save();

    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: 'counselor_prof@example.com', password: 'Password1' });

    const badAvatar = await request(app)
      .put('/api/auth/profile')
      .set('Authorization', `Bearer ${login.body.token}`)
      .send({ profile: { avatar: 'javascript:alert(1)' } });
    expect(badAvatar.status).toBe(400);

    const anonPref = await request(app)
      .put('/api/auth/profile')
      .set('Authorization', `Bearer ${login.body.token}`)
      .send({ preferences: { anonymousMode: true, crisisAlerts: false } });
    expect(anonPref.status).toBe(403);

    const validPref = await request(app)
      .put('/api/auth/profile')
      .set('Authorization', `Bearer ${login.body.token}`)
      .send({ preferences: { crisisAlerts: false } });
    expect(validPref.status).toBe(200);
    expect(validPref.body.user.preferences.anonymousMode).toBe(false);
    expect(validPref.body.user.preferences.crisisAlerts).toBe(false);
  });

  test('allowAnonymous rejects unsigned x-anonymous-id header impersonation', async () => {
    const anonRes = await request(app).post('/api/auth/anonymous').send({});
    expect(anonRes.status).toBe(201);

    const req = { headers: { 'x-anonymous-id': anonRes.body.user.anonymousId } };
    const res = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn()
    };
    const next = jest.fn();

    await allowAnonymous(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(401);
  });

  test('Query-string ?x=/api/auth does not bypass API rate limiter headers', async () => {
    const res = await request(app).get('/api/sessions/my-sessions?x=/api/auth');
    expect(res.status).toBe(401);
    expect(res.headers['ratelimit-limit']).toBeDefined();
  });

  test('security.encryptMessage / decryptMessage uses AES-256-GCM with random IV', () => {
    const plaintext = 'Sensitive crisis note content';
    const encrypted1 = security.encryptMessage(plaintext);
    const encrypted2 = security.encryptMessage(plaintext);

    expect(encrypted1.iv).not.toBe(encrypted2.iv);
    expect(encrypted1.authTag).toBeTruthy();
    expect(security.decryptMessage(encrypted1)).toBe(plaintext);
    expect(security.decryptMessage(encrypted2)).toBe(plaintext);
  });
});
