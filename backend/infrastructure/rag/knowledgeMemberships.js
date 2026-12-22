const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  tenantId: { type: String, required: true },
  userId: { type: mongoose.Schema.Types.ObjectId, required: true },
  role: { type: String, enum: ['member', 'author', 'reviewer'], required: true },
  active: { type: Boolean, required: true },
  changedBy: { type: mongoose.Schema.Types.ObjectId, required: true }
}, { timestamps: true, collection: 'knowledge_memberships' });
schema.index({ tenantId: 1, userId: 1 }, { unique: true });
schema.index({ userId: 1, active: 1, tenantId: 1 });
const Membership = mongoose.model('KnowledgeMembership', schema);
const validTenant = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(value);

async function requireKnowledgeScope(req, res, next) {
  res.set('Cache-Control', 'private, no-store');
  const tenantId = req.get('X-Knowledge-Tenant') ?? 'global';
  if (!validTenant(tenantId)) return res.status(400).json({ error: 'Invalid knowledge tenant' });
  try {
    if (tenantId !== 'global' && !await Membership.exists({ tenantId, userId: req.user._id, active: true })) {
      return res.status(403).json({ code: 'KNOWLEDGE_TENANT_ACCESS_DENIED', error: 'Knowledge tenant access denied' });
    }
    req.knowledgeTenant = tenantId;
    return next();
  } catch (error) {
    return next(error);
  }
}

module.exports = { Membership, validTenant, requireKnowledgeScope };
