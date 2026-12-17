const { Session, Message } = require('../../models');
const { isMongoConnected } = require('../mongo');

const { snapshot } = require('./snapshot');

const participantFields = 'username profile anonymousId role preferences';

const messaging = {
  isConnected: isMongoConnected,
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
    return snapshot(await Message.find(filter)
      .populate('senderId', participantFields)
      .populate({
        path: 'replyTo',
        select: 'message senderId metadata.isDeleted',
        populate: { path: 'senderId', select: participantFields }
      })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit));
  },
  async findMessage(id) {
    return snapshot(await Message.findById(id));
  },
  async replyExists(messageId, sessionId) {
    return Boolean(await Message.exists({ _id: messageId, sessionId, 'metadata.isDeleted': false }));
  },
  async createMessage(input) {
    return snapshot(await Message.create(input));
  },
  async flagForCrisis(messageId, severity, keywords, confidence) {
    const message = await Message.findById(messageId).orFail();
    message.set('metadata.urgencyLevel', severity);
    await message.flagForCrisis(severity, keywords, confidence);
    return snapshot(message.crisisDetection);
  },
  async populateMessage(record, reply) {
    const message = await Message.findById(record._id).orFail();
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
    return snapshot(message);
  },
  async markRead(messageId, userId) {
    await Message.updateOne({ _id: messageId, 'readBy.user': { $ne: userId } }, {
      $push: { readBy: { user: userId, readAt: new Date() } }
    });
  },
  async editMessage(messageId, text) {
    const message = await Message.findById(messageId).orFail();
    message.metadata = message.metadata || {};
    if (!message.metadata.isEdited) message.metadata.originalMessage = message.message;
    message.message = text;
    message.metadata.isEdited = true;
    message.metadata.editedAt = new Date();
    return snapshot(await message.save());
  },
  async deleteMessage(messageId) {
    const message = await Message.findById(messageId).orFail();
    await message.softDelete();
  },
  async reactToMessage(messageId, userId, emoji) {
    const message = await Message.findById(messageId).orFail();
    await message.addReaction(userId, emoji);
    return snapshot(message.reactions);
  },
  sanitizeUserForViewer: (user, viewer) => snapshot(Session.sanitizeUserForViewer(user, viewer))
};

module.exports = { messaging };
