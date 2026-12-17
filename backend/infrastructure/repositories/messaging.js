const { User, Session, Message, CrisisAlert } = require('../../models');
const { isMongoConnected } = require('../mongo');

const participantFields = 'username profile anonymousId role preferences';

const messaging = {
  async findSocketAccount(id) {
    return User.findById(id).select('-password');
  },
  async setPresence(id, online) {
    await User.findByIdAndUpdate(id, { isOnline: online, lastActive: new Date() });
  },
  isConnected: isMongoConnected,
  async listSessionIds(userId, statuses) {
    const sessions = await Session.find({
      $or: [{ patientId: userId }, { helperId: userId }],
      status: { $in: statuses }
    }).select('_id');
    return sessions.map(session => session._id);
  },
  async findSession(id) {
    return Session.findById(id);
  },
  async findSessionWithParticipants(id, includeHelperAnonymousId) {
    return Session.findById(id)
      .populate('patientId', participantFields)
      .populate('helperId', includeHelperAnonymousId ? participantFields : 'username profile role preferences');
  },
  async createEscalatedSession({ escalatedFrom, escalationReason, ...input }) {
    const session = await Session.create({
      ...input,
      helperType: 'counselor',
      status: 'waiting',
      createdAt: new Date(),
      metadata: { escalatedFrom, escalationReason }
    });
    return session.populate('patientId', participantFields);
  },
  async countUnread(sessionIds, userId) {
    return Message.countDocuments({
      sessionId: { $in: sessionIds },
      senderId: { $ne: userId },
      'readBy.user': { $ne: userId },
      'metadata.isDeleted': false
    });
  },
  async listMessages(sessionId, before, skip, limit) {
    const filter = { sessionId, 'metadata.isDeleted': false };
    if (before) filter.createdAt = { $lt: before };
    return Message.find(filter)
      .populate('senderId', participantFields)
      .populate({
        path: 'replyTo',
        select: 'message senderId metadata.isDeleted',
        populate: { path: 'senderId', select: participantFields }
      })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit);
  },
  async findMessage(id) {
    return Message.findById(id);
  },
  async replyExists(messageId, sessionId) {
    return Boolean(await Message.exists({ _id: messageId, sessionId, 'metadata.isDeleted': false }));
  },
  async createMessage(input) {
    return Message.create(input);
  },
  async populateMessage(message, reply) {
    await message.populate('senderId', participantFields);
    if (reply === 'http') {
      await message.populate({
        path: 'replyTo',
        select: 'message senderId',
        populate: { path: 'senderId', select: participantFields }
      });
    } else if (reply === 'socket') {
      await message.populate('replyTo', 'message senderId');
    }
    return message;
  },
  async createCrisisAlert({ user, session, severity, text, location }) {
    const alert = await CrisisAlert.create({
      user, session, severity, type: 'user-report',
      triggerContent: { text },
      metadata: { userLocation: location, socketTriggered: true }
    });
    return alert.populate('user', participantFields);
  },
  sanitizeUserForViewer: (user, viewer) => Session.sanitizeUserForViewer(user, viewer)
};

module.exports = { messaging };
