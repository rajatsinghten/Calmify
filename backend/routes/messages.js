const express = require('express');
const mongoose = require('mongoose');
const { Message, Session } = require('../models');
const { auth, validation } = require('../utils');

let crisisDetection = null;
try {
  crisisDetection = require('../utils/crisisDetection');
} catch (error) {
  console.warn('Crisis detection utility unavailable:', error.message);
}

const router = express.Router();

function sendError(res, status, message, error = null) {
  const payload = { error: message };
  if (process.env.NODE_ENV === 'development' && error) {
    payload.details = error.message;
  }
  return res.status(status).json(payload);
}

function parsePagination(query, defaultLimit = 50, maxLimit = 100) {
  const parsedPage = parseInt(query.page, 10);
  const parsedLimit = parseInt(query.limit, 10);
  const page = Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1;
  const limit = Number.isFinite(parsedLimit) && parsedLimit >= 1
    ? Math.min(parsedLimit, maxLimit)
    : defaultLimit;
  return {
    page,
    limit,
    skip: (page - 1) * limit
  };
}

function extractNormalizedText(body) {
  if (typeof body.message === 'string') {
    return body.message.trim();
  }
  if (body.content && typeof body.content.text === 'string') {
    return body.content.text.trim();
  }
  return '';
}

function sanitizeMessageForViewer(messageDoc, viewerUser) {
  if (!messageDoc) return messageDoc;
  const obj = typeof messageDoc.toObject === 'function' ? messageDoc.toObject() : { ...messageDoc };

  if (obj.senderId) {
    obj.senderId = Session.sanitizeUserForViewer(obj.senderId, viewerUser);
  }

  if (obj.replyTo && typeof obj.replyTo === 'object') {
    if (obj.replyTo.metadata && obj.replyTo.metadata.isDeleted) {
      obj.replyTo.message = '[deleted]';
    }
    if (obj.replyTo.senderId) {
      obj.replyTo.senderId = Session.sanitizeUserForViewer(obj.replyTo.senderId, viewerUser);
    }
  }

  return obj;
}

function canAccessSession(session, user) {
  if (!session || !user) return false;
  const userId = user._id.toString();
  const patientId = session.patientId && (session.patientId._id ? session.patientId._id.toString() : session.patientId.toString());
  const helperId = session.helperId && (session.helperId._id ? session.helperId._id.toString() : session.helperId.toString());
  const isPatient = Boolean(patientId && patientId === userId);
  const isHelper = Boolean(helperId && helperId === userId);
  const isAdmin = user.role === 'admin';
  return isPatient || isHelper || isAdmin;
}

// Get unread message count for user
router.get('/unread-count',
  auth.authenticateToken,
  async (req, res) => {
    try {
      const sessions = await Session.find({
        $or: [
          { patientId: req.user._id },
          { helperId: req.user._id }
        ],
        status: { $in: ['active', 'escalated'] }
      }).select('_id');

      const sessionIds = sessions.map(s => s._id);

      const unreadCount = sessionIds.length === 0
        ? 0
        : await Message.countDocuments({
            sessionId: { $in: sessionIds },
            senderId: { $ne: req.user._id },
            'readBy.user': { $ne: req.user._id },
            'metadata.isDeleted': false
          });

      res.json({
        unreadCount
      });
    } catch (error) {
      console.error('Get unread count error:', error);
      return sendError(res, 500, 'Failed to get unread count', error);
    }
  }
);

// Get messages for a session
router.get('/session/:sessionId',
  auth.authenticateToken,
  validation.validateObjectIdParam('sessionId'),
  async (req, res) => {
    try {
      const { sessionId } = req.params;
      const { before } = req.query;
      const { page, limit, skip } = parsePagination(req.query, 50, 100);

      // Check if user has access to session (only patient, assigned helper, or admin)
      const session = await Session.findById(sessionId);
      if (!session) {
        return res.status(404).json({
          error: 'Session not found'
        });
      }

      if (!canAccessSession(session, req.user)) {
        return res.status(403).json({
          error: 'Access denied to session messages'
        });
      }

      const query = {
        sessionId: sessionId,
        'metadata.isDeleted': false
      };

      if (before !== undefined) {
        if (typeof before !== 'string' || Number.isNaN(Date.parse(before))) {
          return res.status(400).json({
            error: 'Invalid before timestamp'
          });
        }
        query.createdAt = { $lt: new Date(before) };
      }

      const messages = await Message.find(query)
        .populate('senderId', 'username profile anonymousId role preferences')
        .populate({
          path: 'replyTo',
          select: 'message senderId metadata.isDeleted',
          populate: {
            path: 'senderId',
            select: 'username profile anonymousId role preferences'
          }
        })
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit);

      // Mark messages as read by current user
      const unreadMessages = messages.filter(msg =>
        !msg.readBy.some(r => r && r.user && r.user.toString() === req.user._id.toString())
      );

      if (unreadMessages.length > 0) {
        await Promise.all(
          unreadMessages.map(msg => msg.markAsRead(req.user._id))
        );
      }

      const sanitizedMessages = messages.reverse().map(msg => sanitizeMessageForViewer(msg, req.user));

      res.json({
        messages: sanitizedMessages,
        pagination: {
          page,
          limit,
          hasMore: messages.length === limit
        }
      });
    } catch (error) {
      console.error('Get messages error:', error);
      return sendError(res, 500, 'Failed to get messages', error);
    }
  }
);

// Send message
router.post('/',
  auth.authenticateToken,
  validation.validate(validation.validateMessage),
  async (req, res) => {
    try {
      const { sessionId, replyTo } = req.body;

      if (typeof sessionId !== 'string' || !mongoose.Types.ObjectId.isValid(sessionId)) {
        return res.status(400).json({
          error: 'Valid sessionId is required'
        });
      }

      const normalizedText = extractNormalizedText(req.body);
      if (!normalizedText || normalizedText.length > 2000) {
        return res.status(400).json({
          error: 'Message must be between 1 and 2000 characters'
        });
      }

      // Check if user has access to session
      const session = await Session.findById(sessionId)
        .populate('patientId', 'username profile anonymousId role preferences')
        .populate('helperId', 'username profile anonymousId role preferences');

      if (!session) {
        return res.status(404).json({
          error: 'Session not found'
        });
      }

      if (!['active', 'escalated'].includes(session.status)) {
        return res.status(400).json({
          error: session.status === 'closed'
            ? 'Cannot send message to a closed session'
            : 'Cannot send message to inactive session'
        });
      }

      // Check if user is either the patient or the assigned helper in this session
      const isPatient = Boolean(session.patientId && session.patientId._id.toString() === req.user._id.toString());
      const isHelper = Boolean(session.helperId && session.helperId._id.toString() === req.user._id.toString());

      if (!isPatient && !isHelper) {
        return res.status(403).json({
          error: 'Must be session participant to send messages'
        });
      }

      // Prevent cross-session IDOR / soft-deleted replyTo references
      let validatedReplyTo = undefined;
      if (replyTo) {
        const replyExists = await Message.exists({
          _id: replyTo,
          sessionId: session._id,
          'metadata.isDeleted': false
        });

        if (!replyExists) {
          return res.status(400).json({
            error: 'Invalid replyTo message for this session'
          });
        }
        validatedReplyTo = replyTo;
      }

      const newMessage = new Message({
        sessionId: session._id,
        senderId: req.user._id,
        message: normalizedText,
        senderRole: req.user.role || 'patient',
        messageType: 'text',
        replyTo: validatedReplyTo
      });

      await newMessage.save();
      await session.incrementMessageCount();

      // Run crisis detection safely without failing message delivery on downstream errors
      if (crisisDetection && typeof crisisDetection.processMessageForCrisis === 'function') {
        try {
          await crisisDetection.processMessageForCrisis(newMessage);
        } catch (crisisError) {
          console.error('Crisis detection processing error for message:', newMessage._id, crisisError);
        }
      }

      await newMessage.populate('senderId', 'username profile anonymousId role preferences');

      if (validatedReplyTo) {
        await newMessage.populate({
          path: 'replyTo',
          select: 'message senderId',
          populate: {
            path: 'senderId',
            select: 'username profile anonymousId role preferences'
          }
        });
      }

      res.status(201).json({
        message: 'Message sent successfully',
        data: sanitizeMessageForViewer(newMessage, req.user)
      });
    } catch (error) {
      console.error('Send message error:', error);
      return sendError(res, 500, 'Failed to send message', error);
    }
  }
);

// Edit message
router.put('/:messageId',
  auth.authenticateToken,
  validation.validateObjectIdParam('messageId'),
  validation.validate(validation.validateMessage),
  async (req, res) => {
    try {
      const { messageId } = req.params;
      const normalizedText = extractNormalizedText(req.body);

      if (!normalizedText || normalizedText.length > 2000) {
        return res.status(400).json({
          error: 'Message must be between 1 and 2000 characters'
        });
      }

      const message = await Message.findById(messageId);
      if (!message) {
        return res.status(404).json({
          error: 'Message not found'
        });
      }

      if (message.metadata && message.metadata.isDeleted) {
        return res.status(400).json({
          error: 'Cannot edit a deleted message'
        });
      }

      // Only sender can edit their message
      if (!message.senderId || message.senderId.toString() !== req.user._id.toString()) {
        return res.status(403).json({
          error: 'Can only edit your own messages'
        });
      }

      const session = await Session.findById(message.sessionId).select('status');
      if (!session || session.status === 'closed') {
        return res.status(400).json({
          error: 'Cannot edit messages in a closed session'
        });
      }

      // Cannot edit messages older than 15 minutes
      const fifteenMinutesAgo = new Date(Date.now() - 15 * 60 * 1000);
      if (message.createdAt < fifteenMinutesAgo) {
        return res.status(400).json({
          error: 'Cannot edit messages older than 15 minutes'
        });
      }

      message.metadata = message.metadata || {};
      if (!message.metadata.isEdited) {
        message.metadata.originalMessage = message.message;
      }

      message.message = normalizedText;
      message.metadata.isEdited = true;
      message.metadata.editedAt = new Date();

      await message.save();
      await message.populate('senderId', 'username profile anonymousId role preferences');

      res.json({
        message: 'Message updated successfully',
        data: sanitizeMessageForViewer(message, req.user)
      });
    } catch (error) {
      console.error('Edit message error:', error);
      return sendError(res, 500, 'Failed to edit message', error);
    }
  }
);

// Delete message
router.delete('/:messageId',
  auth.authenticateToken,
  validation.validateObjectIdParam('messageId'),
  async (req, res) => {
    try {
      const { messageId } = req.params;

      const message = await Message.findById(messageId);
      if (!message || (message.metadata && message.metadata.isDeleted)) {
        return res.status(404).json({
          error: 'Message not found'
        });
      }

      const session = await Session.findById(message.sessionId).select('patientId helperId');
      const isSender = Boolean(message.senderId && message.senderId.toString() === req.user._id.toString());
      const isAdmin = req.user.role === 'admin';
      const isAssignedCounselor = Boolean(
        req.user.role === 'counselor' &&
        session &&
        session.helperId &&
        session.helperId.toString() === req.user._id.toString()
      );

      if (!isSender && !isAdmin && !isAssignedCounselor) {
        return res.status(403).json({
          error: 'Insufficient permissions to delete message'
        });
      }

      await message.softDelete();

      res.json({
        message: 'Message deleted successfully'
      });
    } catch (error) {
      console.error('Delete message error:', error);
      return sendError(res, 500, 'Failed to delete message', error);
    }
  }
);

// Add reaction to message
router.post('/:messageId/react',
  auth.authenticateToken,
  validation.validateObjectIdParam('messageId'),
  async (req, res) => {
    try {
      const { messageId } = req.params;
      const { emoji } = req.body;

      if (typeof emoji !== 'string' || emoji.trim().length < 1 || emoji.trim().length > 32) {
        return res.status(400).json({
          error: 'Emoji must be a non-empty string up to 32 characters'
        });
      }

      const message = await Message.findById(messageId);
      if (!message) {
        return res.status(404).json({
          error: 'Message not found'
        });
      }

      if (message.metadata && message.metadata.isDeleted) {
        return res.status(400).json({
          error: 'Cannot react to a deleted message'
        });
      }

      const session = await Session.findById(message.sessionId).select('patientId helperId status');
      if (!session) {
        return res.status(404).json({
          error: 'Session not found'
        });
      }

      if (!['active', 'escalated'].includes(session.status)) {
        return res.status(400).json({
          error: 'Cannot react to messages in an inactive or closed session'
        });
      }

      const isPatient = Boolean(session.patientId && session.patientId.toString() === req.user._id.toString());
      const isHelper = Boolean(session.helperId && session.helperId.toString() === req.user._id.toString());

      if (!isPatient && !isHelper) {
        return res.status(403).json({
          error: 'Must be a participant in this session to react to messages'
        });
      }

      await message.addReaction(req.user._id, emoji.trim());

      res.json({
        message: 'Reaction added successfully',
        reactions: message.reactions
      });
    } catch (error) {
      console.error('Add reaction error:', error);
      return sendError(res, 500, 'Failed to add reaction', error);
    }
  }
);

module.exports = router;
