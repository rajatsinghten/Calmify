const express = require('express');
const mongoose = require('mongoose');
const { auth } = require('../utils');
const { User } = require('../models');
const { Membership, validTenant } = require('../infrastructure/rag/knowledgeMemberships');
const { KnowledgeDraft, KnowledgeGovernanceError, submitDraft, publishDraft, revokeVersion } = require('../infrastructure/rag/knowledgeGovernance');

const router = express.Router();
router.use((req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
});
router.use(auth.authenticateToken);

function handle(action) {
  return async (req, res, next) => {
    try {
      await action(req, res);
    } catch (error) {
      if (error instanceof KnowledgeGovernanceError) return res.status(400).json({ error: error.message });
      if (error.code === 11000) return res.status(409).json({ error: 'A conflicting record already exists' });
      return next(error);
    }
  };
}

router.param('tenantId', (req, res, next, tenantId) => {
  if (!validTenant(tenantId)) return res.status(400).json({ error: 'Invalid knowledge tenant' });
  next();
});

function requireMembership(...roles) {
  return async (req, res, next) => {
    try {
      const { tenantId } = req.params;
      const canAccess = await Membership.exists({ tenantId, userId: req.user._id, role: { $in: roles }, active: true });
      if (!canAccess) return res.status(403).json({ error: 'Knowledge role required in this tenant' });
      return next();
    } catch (error) {
      return next(error);
    }
  };
}

router.get('/memberships', handle(async (req, res) => {
  const memberships = await Membership.find({ userId: req.user._id, active: true, tenantId: { $ne: 'global' } })
    .sort({ tenantId: 1 }).select('tenantId role -_id').lean();
  return res.json({ memberships });
}));

router.put('/:tenantId/members/:userId', auth.requireAdmin, handle(async (req, res) => {
  const { tenantId, userId } = req.params;
  const { role, active } = req.body ?? {};
  if (!mongoose.isObjectIdOrHexString(userId) || !['member', 'author', 'reviewer'].includes(role) || typeof active !== 'boolean') {
    return res.status(400).json({ error: 'Supply a valid user ID, role, and active flag' });
  }
  if (active) {
    const account = await User.findById(userId).select('email isActive');
    if (!account?.isActive || account.email?.endsWith('@anonymous.temp')) {
      return res.status(404).json({ error: 'Eligible account not found' });
    }
  }
  await Membership.init();
  const membership = await Membership.findOneAndUpdate({ tenantId, userId }, {
    $set: { role, active, changedBy: req.user._id }
  }, { upsert: true, new: true, runValidators: true });
  return res.json(membership);
}));

router.get('/:tenantId/drafts', requireMembership('author', 'reviewer'), handle(async (req, res) => {
  const drafts = await KnowledgeDraft.find({ tenantId: req.params.tenantId }).sort({ createdAt: -1, _id: -1 })
    .limit(50).select('documentId version title source category submittedBy createdAt').lean();
  return res.json({ drafts });
}));

router.get('/:tenantId/drafts/:documentId/:version', requireMembership('author', 'reviewer'), handle(async (req, res) => {
  const { tenantId, documentId, version } = req.params;
  const draft = await KnowledgeDraft.findOne({ tenantId, documentId, version }).lean();
  if (!draft) return res.status(404).json({ error: 'Draft not found' });
  return res.json(draft);
}));

router.post('/:tenantId/drafts', requireMembership('author', 'reviewer'), handle(async (req, res) => {
  const draft = await submitDraft({ ...req.body, tenantId: req.params.tenantId }, String(req.user._id));
  return res.status(201).json(draft);
}));

router.post('/:tenantId/drafts/:documentId/:version/publish', requireMembership('reviewer'), handle(async (req, res) => {
  const document = await publishDraft(req.params, String(req.user._id), req.body?.previousVersion);
  return res.json({ documentId: document.documentId, version: document.version, approved: document.approved });
}));

router.post('/:tenantId/documents/:documentId/:version/revoke', requireMembership('reviewer'), handle(async (req, res) => {
  const document = await revokeVersion(req.params, String(req.user._id));
  return res.json({ documentId: document.documentId, version: document.version, approved: document.approved });
}));

module.exports = router;
