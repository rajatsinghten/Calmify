const Session = require('../../models/Session');
const { snapshot } = require('./snapshot');

const participantFields = 'username profile anonymousId role preferences';

const care = {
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
