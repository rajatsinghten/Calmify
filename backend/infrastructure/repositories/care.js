const Session = require('../../models/Session');
const { snapshot } = require('./snapshot');

const participantFields = 'username profile anonymousId role preferences';

const care = {
  // Legacy handlers still hold hydrated sessions for reads and response rendering.
  createSession(input) {
    return Session.create(input);
  },
  saveSession(session) {
    return session.save();
  },
  endSession(session, ...details) {
    return session.endSession(...details);
  },
  escalateLoadedSession(session, severity, reason, options) {
    return session.escalateSession(severity, reason, options);
  },
  acceptWaitingSession(id, allowedTypes, assignment) {
    return Session.findOneAndUpdate(
      { _id: id, status: 'waiting', helperId: null, helperType: { $in: allowedTypes } },
      { $set: assignment },
      { new: true }
    );
  },
  claimCrisisSession(id, counselorId) {
    const now = new Date();
    return Session.findOneAndUpdate(
      { _id: id, status: { $ne: 'closed' }, helperId: null },
      { $set: { helperId: counselorId, helperType: 'counselor', status: 'active', acceptedAt: now, startedAt: now } },
      { new: true }
    );
  },
  updateWaitingTime(id, waitingTime) {
    return Session.updateOne({ _id: id }, { $set: { waitingTime } });
  },
  async listSessionIds(userId, statuses) {
    const sessions = await Session.find({
      $or: [{ patientId: userId }, { helperId: userId }],
      status: { $in: statuses }
    }).select('_id');
    return sessions.map(session => String(session._id));
  },
  async findSession(id) {
    return snapshot(await Session.findById(id));
  },
  async findSessionWithParticipants(id, includeHelperAnonymousId) {
    return snapshot(await Session.findById(id)
      .populate('patientId', participantFields)
      .populate('helperId', includeHelperAnonymousId ? participantFields : 'username profile role preferences'));
  },
  async createEscalatedSession({ escalatedFrom, escalationReason, ...input }) {
    const session = await Session.create({
      ...input,
      helperType: 'counselor',
      status: 'waiting',
      createdAt: new Date(),
      metadata: { escalatedFrom, escalationReason }
    });
    return snapshot(await session.populate('patientId', participantFields));
  },
  async incrementSessionMessageCount(sessionId) {
    const session = await Session.findById(sessionId).orFail();
    await session.incrementMessageCount();
  },
  async updateSession(sessionId, { escalationReason, ...patch }) {
    const session = await Session.findById(sessionId).orFail();
    session.set(patch);
    if (escalationReason !== undefined) session.set('metadata.escalationReason', escalationReason);
    await session.save();
  },
  async escalateSession(sessionId, severity, reason) {
    const session = await Session.findById(sessionId).orFail();
    await session.escalateSession(severity, reason);
  }
};

module.exports = { care };
