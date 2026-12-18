const Session = require('../../models/Session');
const { snapshot } = require('./snapshot');

const participantFields = 'username profile anonymousId role preferences';

const care = {
  async createSession(input) {
    const session = await Session.create(input);
    return snapshot(await session.populate('patientId', participantFields));
  },
  async finishSession({ id, notes, rating, feedback, isPatient, actorId, includeParticipants }) {
    const session = await Session.findById(id).orFail();
    await session.endSession(notes, rating, feedback, { isPatient, actorId });
    if (includeParticipants) {
      await session.populate('patientId helperId', participantFields);
    }
    return snapshot(session);
  },
  async declineWaitingSession({ id, helperId, helperRole, reason }) {
    const session = await Session.findOneAndUpdate(
      { _id: id, status: 'waiting', 'metadata.declines.helperId': { $ne: helperId } },
      { $push: { 'metadata.declines': { helperId, helperRole, reason, declinedAt: new Date() } } },
      { new: true }
    );
    if (!session) return null;
    await Session.updateOne(
      { _id: id, 'metadata.offeredHelperId': helperId },
      { $set: { 'metadata.offeredHelperId': null } }
    );
    return snapshot(session);
  },
  async acceptWaitingSession(id, allowedTypes, assignment) {
    return snapshot(await Session.findOneAndUpdate(
      { _id: id, status: 'waiting', helperId: null, helperType: { $in: allowedTypes } },
      { $set: assignment },
      { new: true }
    ).populate('patientId helperId', participantFields));
  },
  async claimCrisisSession(id, counselorId) {
    const now = new Date();
    return snapshot(await Session.findOneAndUpdate(
      { _id: id, status: { $ne: 'closed' }, helperId: null },
      { $set: { helperId: counselorId, helperType: 'counselor', status: 'active', acceptedAt: now, startedAt: now } },
      { new: true }
    ));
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
  async updateSession(sessionId, { escalationReason, ...patch }, expectedStatus) {
    const session = await Session.findOne({
      _id: sessionId,
      ...(expectedStatus === undefined ? {} : { status: expectedStatus })
    }).orFail();
    session.set(patch);
    if (escalationReason !== undefined) session.set('metadata.escalationReason', escalationReason);
    await session.save();
    return snapshot(session);
  },
  async escalateSession(sessionId, severity, reason, { allowDowngrade, includeParticipants, targetCounselor } = {}) {
    const session = await Session.findById(sessionId).orFail();
    if (targetCounselor && severity === 'critical') session.helperType = 'counselor';
    await session.escalateSession(severity, reason, { allowDowngrade });
    if (includeParticipants) await session.populate('patientId helperId', participantFields);
    return snapshot(session);
  }
};

module.exports = { care };
