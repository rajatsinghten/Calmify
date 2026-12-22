const mongoose = require('mongoose');

const citationSchema = new mongoose.Schema({
  documentId: String,
  tenantId: String,
  title: String,
  source: String,
  version: String,
  category: String,
  score: Number
}, { _id: false });

const aiChatMessageSchema = new mongoose.Schema({
  role: {
    type: String,
    enum: ['user', 'assistant', 'system'],
    required: true
  },
  content: {
    type: String,
    required: true,
    maxlength: 5000
  },
  citations: { type: [citationSchema], default: undefined },
  timestamp: {
    type: Date,
    default: Date.now
  },
  crisisDetected: {
    type: Boolean,
    default: false
  }
});

const aiChatSchema = new mongoose.Schema({
  tenantId: { type: String, default: 'global', immutable: true },
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  title: {
    type: String,
    required: true,
    maxlength: 200
  },
  messages: [aiChatMessageSchema],
  isActive: {
    type: Boolean,
    default: true
  },
  crisisDetected: {
    type: Boolean,
    default: false
  },
  lastMessageAt: {
    type: Date,
    default: Date.now
  },
  messageCount: {
    type: Number,
    default: 0
  },
  conversationSummary: {
    type: String,
    maxlength: 1000
  }
}, {
  timestamps: true
});

// Indexes for efficient queries
aiChatSchema.index({ userId: 1, createdAt: -1 });
aiChatSchema.index({ userId: 1, isActive: 1 });
aiChatSchema.index({ lastMessageAt: -1 });
aiChatSchema.index({ crisisDetected: 1 });

const MAX_STORED_MESSAGES = 200;

// Method to add a message (with bounded message window to prevent unbounded document growth)
aiChatSchema.methods.addMessage = function(role, content, crisisDetected = false, citations) {
  this.messages.push({
    role,
    content,
    crisisDetected,
    citations,
    timestamp: new Date()
  });

  if (this.messages.length > MAX_STORED_MESSAGES) {
    this.messages = this.messages.slice(-MAX_STORED_MESSAGES);
  }

  this.lastMessageAt = new Date();
  this.messageCount = (this.messageCount || 0) + 1;

  // Update crisis detection if any message has crisis
  if (crisisDetected) {
    this.crisisDetected = true;
  }

  // Auto-generate title from first user message if not set
  if (!this.title || this.title === 'New Chat') {
    const firstUserMessage = this.messages.find(m => m.role === 'user');
    if (firstUserMessage) {
      this.title = this.generateTitleFromMessage(firstUserMessage.content);
    }
  }

  return this.save();
};

// Method to generate title from message
aiChatSchema.methods.generateTitleFromMessage = function(message) {
  // Take first 50 characters and add ellipsis if longer
  let title = message.trim();
  if (title.length > 50) {
    title = title.substring(0, 47) + '...';
  }
  
  // Capitalize first letter
  title = title.charAt(0).toUpperCase() + title.slice(1);
  
  return title;
};

// Method to get recent messages for context
aiChatSchema.methods.getRecentMessages = function(limit = 20) {
  const safeLimit = Math.min(MAX_STORED_MESSAGES, Math.max(1, parseInt(limit, 10) || 20));
  return this.messages.slice(-safeLimit);
};

// Method to mark as inactive
aiChatSchema.methods.markInactive = function() {
  this.isActive = false;
  return this.save();
};

// Chats saved before tenant support belong to the global scope.
aiChatSchema.statics.scope = function(userId, tenantId = 'global') {
  return { userId, tenantId: tenantId === 'global' ? { $in: ['global', null] } : tenantId };
};

// Static method to get user's chat history (closed/inactive chats)
aiChatSchema.statics.getUserChatHistory = function(userId, limit = 20, tenantId = 'global') {
  const safeLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
  return this.find({ ...this.scope(userId, tenantId), isActive: false })
    .sort({ lastMessageAt: -1 })
    .limit(safeLimit)
    .select('title lastMessageAt messageCount crisisDetected createdAt');
};

// Static method to get active chat for user
aiChatSchema.statics.getActiveChat = function(userId, tenantId = 'global') {
  return this.findOne({ ...this.scope(userId, tenantId), isActive: true })
    .sort({ lastMessageAt: -1 })
    .select('_id title lastMessageAt messageCount crisisDetected createdAt messages');
};

// Static method to create new chat, marking prior active chats inactive
aiChatSchema.statics.createNewChat = async function(userId, title = 'New Chat', tenantId = 'global') {
  await this.updateMany(
    { ...this.scope(userId, tenantId), isActive: true },
    { $set: { isActive: false } }
  );

  const sanitizedTitle = (typeof title === 'string' && title.trim())
    ? title.trim().slice(0, 200)
    : 'New Chat';

  return this.create({
    userId,
    tenantId,
    title: sanitizedTitle,
    messages: [],
    isActive: true,
    messageCount: 0
  });
};

module.exports = mongoose.model('AIChat', aiChatSchema);
