const express = require('express');
const mongoose = require('mongoose');
const { Note, User, Session, CrisisAlert } = require('../models');
const { auth, validation } = require('../utils');

const router = express.Router();

const VALID_NOTE_TYPES = [
  'session_note',
  'assessment',
  'treatment_plan',
  'progress_note',
  'risk_assessment',
  'general',
  'follow_up',
  'referral'
];
const VALID_PRIORITIES = ['low', 'medium', 'high', 'urgent'];
const VALID_STATUSES = ['draft', 'finalized', 'archived'];

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parsePagination(query, defaultLimit = 20, maxLimit = 100) {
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

function sanitizePatientObject(patientDoc, { includeEmail = false } = {}) {
  if (!patientDoc || typeof patientDoc !== 'object') {
    return patientDoc;
  }

  const obj = typeof patientDoc.toObject === 'function' ? patientDoc.toObject() : { ...patientDoc };
  if (!obj._id && !obj.username && !obj.anonymousId) {
    return obj;
  }

  if (obj.preferences && obj.preferences.anonymousMode) {
    return {
      _id: obj._id,
      anonymousId: obj.anonymousId,
      username: obj.anonymousId || 'Anonymous',
      isAnonymous: true
    };
  }

  const sanitized = {
    _id: obj._id,
    username: obj.username,
    profile: obj.profile
  };

  if (includeEmail && obj.email) {
    sanitized.email = obj.email;
  }

  return sanitized;
}

function sanitizeNoteForResponse(noteDoc) {
  if (!noteDoc) return noteDoc;
  const obj = typeof noteDoc.toObject === 'function' ? noteDoc.toObject() : { ...noteDoc };
  if (obj.patient) {
    obj.patient = sanitizePatientObject(obj.patient, { includeEmail: true });
  }
  return obj;
}

async function getAuthorizedPatientIdsForCounselor(counselorId) {
  const [sessionPatients, notePatients, alertPatients] = await Promise.all([
    Session.distinct('patientId', { helperId: counselorId }),
    Note.distinct('patient', { counselor: counselorId }),
    CrisisAlert.distinct('user', {
      $or: [
        { assignedTo: counselorId },
        { 'response.respondedBy': counselorId }
      ]
    })
  ]);

  const idSet = new Set();
  [...sessionPatients, ...notePatients, ...alertPatients].forEach(id => {
    if (id) idSet.add(id.toString());
  });

  return Array.from(idSet).map(id => new mongoose.Types.ObjectId(id));
}

async function counselorHasPatientAccess(counselorId, patientId) {
  const [hasSession, hasNote, hasAlert] = await Promise.all([
    Session.exists({ patientId, helperId: counselorId }),
    Note.exists({ patient: patientId, counselor: counselorId }),
    CrisisAlert.exists({
      user: patientId,
      $or: [
        { assignedTo: counselorId },
        { 'response.respondedBy': counselorId }
      ]
    })
  ]);

  return Boolean(hasSession || hasNote || hasAlert);
}

// Get all notes for a counselor
router.get('/',
  auth.authenticateToken,
  auth.requireCounselorOrAdmin,
  async (req, res) => {
    try {
      const {
        patientId,
        sessionId,
        type,
        priority,
        status,
        tags,
        fromDate,
        toDate,
        search
      } = req.query;

      const { page, limit, skip } = parsePagination(req.query, 20, 100);
      const counselorId = req.user._id;

      // Build query scoped by note ownership unless admin
      const query = req.user.role === 'admin' ? {} : { counselor: counselorId };

      if (patientId !== undefined) {
        if (typeof patientId !== 'string' || !mongoose.Types.ObjectId.isValid(patientId)) {
          return res.status(400).json({
            success: false,
            error: 'Invalid patientId filter'
          });
        }
        query.patient = patientId;
      }

      if (sessionId !== undefined) {
        if (typeof sessionId !== 'string' || !mongoose.Types.ObjectId.isValid(sessionId)) {
          return res.status(400).json({
            success: false,
            error: 'Invalid sessionId filter'
          });
        }
        query.session = sessionId;
      }

      if (type !== undefined && type !== 'all') {
        if (typeof type !== 'string' || !VALID_NOTE_TYPES.includes(type)) {
          return res.status(400).json({
            success: false,
            error: 'Invalid note type filter'
          });
        }
        query.type = type;
      }

      if (priority !== undefined && priority !== 'all') {
        if (typeof priority !== 'string' || !VALID_PRIORITIES.includes(priority)) {
          return res.status(400).json({
            success: false,
            error: 'Invalid priority filter'
          });
        }
        query.priority = priority;
      }

      if (status !== undefined && status !== 'all') {
        if (typeof status !== 'string' || !VALID_STATUSES.includes(status)) {
          return res.status(400).json({
            success: false,
            error: 'Invalid status filter'
          });
        }
        query.status = status;
      }

      if (tags !== undefined) {
        const tagArray = Array.isArray(tags) ? tags : [tags];
        if (!tagArray.every(t => typeof t === 'string')) {
          return res.status(400).json({
            success: false,
            error: 'Tags filter must contain strings'
          });
        }
        query.tags = { $in: tagArray.map(t => t.trim()).filter(Boolean) };
      }

      if (fromDate !== undefined || toDate !== undefined) {
        query.createdAt = {};
        if (fromDate !== undefined) {
          if (typeof fromDate !== 'string' || Number.isNaN(Date.parse(fromDate))) {
            return res.status(400).json({
              success: false,
              error: 'Invalid fromDate filter'
            });
          }
          query.createdAt.$gte = new Date(fromDate);
        }
        if (toDate !== undefined) {
          if (typeof toDate !== 'string' || Number.isNaN(Date.parse(toDate))) {
            return res.status(400).json({
              success: false,
              error: 'Invalid toDate filter'
            });
          }
          query.createdAt.$lte = new Date(toDate);
        }
      }

      // Escaped text search to prevent ReDoS
      if (search !== undefined) {
        if (typeof search !== 'string') {
          return res.status(400).json({
            success: false,
            error: 'Search query must be a string'
          });
        }
        const trimmedSearch = search.trim();
        if (trimmedSearch) {
          const safePattern = escapeRegex(trimmedSearch.slice(0, 100));
          const searchRegex = new RegExp(safePattern, 'i');
          query.$or = [
            { title: searchRegex },
            { content: searchRegex },
            { tags: searchRegex }
          ];
        }
      }

      const [notes, total] = await Promise.all([
        Note.find(query)
          .populate('patient', 'username email profile.firstName profile.lastName anonymousId preferences')
          .populate('session', 'title helperType createdAt status')
          .sort({ createdAt: -1 })
          .limit(limit)
          .skip(skip),
        Note.countDocuments(query)
      ]);

      res.json({
        success: true,
        data: {
          notes: notes.map(sanitizeNoteForResponse),
          pagination: {
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit)
          }
        }
      });
    } catch (error) {
      console.error('Error fetching notes:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch notes'
      });
    }
  }
);

// Get all unique tags for a counselor
router.get('/tags/all',
  auth.authenticateToken,
  auth.requireCounselorOrAdmin,
  async (req, res) => {
    try {
      const matchStage = req.user.role === 'admin' ? {} : { counselor: req.user._id };

      const tags = await Note.aggregate([
        { $match: matchStage },
        { $unwind: '$tags' },
        { $group: { _id: '$tags', count: { $sum: 1 } } },
        { $sort: { count: -1 } },
        { $limit: 50 }
      ]);

      res.json({
        success: true,
        data: tags.map(tag => ({
          name: tag._id,
          count: tag.count
        }))
      });
    } catch (error) {
      console.error('Error fetching tags:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch tags'
      });
    }
  }
);

// Get notes summary/statistics
router.get('/stats/summary',
  auth.authenticateToken,
  auth.requireCounselorOrAdmin,
  async (req, res) => {
    try {
      const matchStage = req.user.role === 'admin' ? {} : { counselor: req.user._id };

      const stats = await Note.aggregate([
        { $match: matchStage },
        {
          $group: {
            _id: null,
            totalNotes: { $sum: 1 },
            draftNotes: { $sum: { $cond: [{ $eq: ['$status', 'draft'] }, 1, 0] } },
            finalizedNotes: { $sum: { $cond: [{ $eq: ['$status', 'finalized'] }, 1, 0] } },
            urgentNotes: { $sum: { $cond: [{ $eq: ['$priority', 'urgent'] }, 1, 0] } },
            followUpRequired: { $sum: { $cond: ['$followUpRequired', 1, 0] } }
          }
        }
      ]);

      const summary = stats[0] || {
        totalNotes: 0,
        draftNotes: 0,
        finalizedNotes: 0,
        urgentNotes: 0,
        followUpRequired: 0
      };

      const typeStats = await Note.aggregate([
        { $match: matchStage },
        { $group: { _id: '$type', count: { $sum: 1 } } },
        { $sort: { count: -1 } }
      ]);

      res.json({
        success: true,
        data: {
          summary,
          typeDistribution: typeStats
        }
      });
    } catch (error) {
      console.error('Error fetching notes stats:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch notes statistics'
      });
    }
  }
);

// Search for patients by username or name (scoped to patients associated with the counselor)
router.get('/search-patients',
  auth.authenticateToken,
  auth.requireCounselorOrAdmin,
  async (req, res) => {
    try {
      const { query } = req.query;
      const { limit } = parsePagination(req.query, 10, 100);

      if (typeof query !== 'string' || query.trim().length < 2) {
        return res.status(400).json({
          success: false,
          error: 'Search query must be a string at least 2 characters long'
        });
      }

      const safePattern = escapeRegex(query.trim().slice(0, 100));
      const searchRegex = new RegExp(safePattern, 'i');

      const patientFilter = {
        role: 'patient',
        $or: [
          { username: searchRegex },
          { 'profile.firstName': searchRegex },
          { 'profile.lastName': searchRegex },
          { anonymousId: searchRegex }
        ]
      };

      if (req.user.role !== 'admin') {
        const authorizedPatientIds = await getAuthorizedPatientIdsForCounselor(req.user._id);
        if (authorizedPatientIds.length === 0) {
          return res.json({ success: true, data: [] });
        }
        patientFilter._id = { $in: authorizedPatientIds };
      }

      const patients = await User.find(patientFilter)
        .select('_id username email profile.firstName profile.lastName anonymousId preferences')
        .limit(limit);

      res.json({
        success: true,
        data: patients.map(patient => {
          if (patient.preferences?.anonymousMode) {
            return {
              _id: patient._id,
              username: patient.anonymousId || 'Anonymous',
              anonymousId: patient.anonymousId,
              displayName: patient.anonymousId || 'Anonymous',
              isAnonymous: true
            };
          }

          return {
            _id: patient._id,
            username: patient.username,
            email: patient.email,
            displayName: `${patient.profile?.firstName || ''} ${patient.profile?.lastName || ''}`.trim() ||
              patient.username
          };
        })
      });
    } catch (error) {
      console.error('Error searching patients:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to search patients'
      });
    }
  }
);

// Get notes for a specific patient
router.get('/patient/:patientId',
  auth.authenticateToken,
  auth.requireCounselorOrAdmin,
  validation.validateObjectIdParam('patientId'),
  async (req, res) => {
    try {
      const { patientId } = req.params;
      const counselorId = req.user._id;
      const { page, limit, skip } = parsePagination(req.query, 20, 100);

      // Verify patient exists
      const patient = await User.findById(patientId)
        .select('_id username role profile anonymousId preferences');
      if (!patient || patient.role !== 'patient') {
        return res.status(404).json({
          success: false,
          error: 'Patient not found'
        });
      }

      // Verify counselor has an active/historical relationship with this patient
      if (req.user.role !== 'admin') {
        const hasAccess = await counselorHasPatientAccess(counselorId, patient._id);
        if (!hasAccess) {
          return res.status(403).json({
            success: false,
            error: 'Not authorized to access notes for this patient'
          });
        }
      }

      const noteQuery = req.user.role === 'admin'
        ? { patient: patient._id }
        : { counselor: counselorId, patient: patient._id };

      const [notes, total] = await Promise.all([
        Note.find(noteQuery)
          .populate('session', 'title helperType createdAt status')
          .sort({ createdAt: -1 })
          .limit(limit)
          .skip(skip),
        Note.countDocuments(noteQuery)
      ]);

      res.json({
        success: true,
        data: {
          notes,
          patient: sanitizePatientObject(patient),
          pagination: {
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit)
          }
        }
      });
    } catch (error) {
      console.error('Error fetching patient notes:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch patient notes'
      });
    }
  }
);

// Get a specific note
router.get('/:noteId',
  auth.authenticateToken,
  auth.requireCounselorOrAdmin,
  validation.validateObjectIdParam('noteId'),
  async (req, res) => {
    try {
      const { noteId } = req.params;
      const query = req.user.role === 'admin'
        ? { _id: noteId }
        : { _id: noteId, counselor: req.user._id };

      const note = await Note.findOne(query)
        .populate('patient', 'username email profile.firstName profile.lastName anonymousId preferences')
        .populate('session', 'title helperType createdAt status');

      if (!note) {
        return res.status(404).json({
          success: false,
          error: 'Note not found'
        });
      }

      res.json({
        success: true,
        data: sanitizeNoteForResponse(note)
      });
    } catch (error) {
      console.error('Error fetching note:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch note'
      });
    }
  }
);

// Create a new note
router.post('/',
  auth.authenticateToken,
  auth.requireCounselorOrAdmin,
  async (req, res) => {
    try {
      const counselorId = req.user._id;
      const {
        title,
        content,
        patient: patientId,
        session: sessionId,
        type = 'general',
        priority = 'medium',
        tags = [],
        confidential = true,
        followUpRequired = false,
        followUpDate,
        followUpNotes,
        status = 'draft'
      } = req.body;

      if (typeof title !== 'string' || !title.trim() || title.trim().length > 200) {
        return res.status(400).json({
          success: false,
          error: 'Title is required and must be a string up to 200 characters'
        });
      }

      if (typeof content !== 'string' || !content.trim() || content.trim().length > 5000) {
        return res.status(400).json({
          success: false,
          error: 'Content is required and must be a string up to 5000 characters'
        });
      }

      if (typeof patientId !== 'string' || !patientId.trim()) {
        return res.status(400).json({
          success: false,
          error: 'Valid patient ID or username is required'
        });
      }

      if (typeof type !== 'string' || !VALID_NOTE_TYPES.includes(type)) {
        return res.status(400).json({
          success: false,
          error: 'Invalid note type'
        });
      }

      if (typeof priority !== 'string' || !VALID_PRIORITIES.includes(priority)) {
        return res.status(400).json({
          success: false,
          error: 'Invalid priority'
        });
      }

      if (typeof status !== 'string' || !VALID_STATUSES.includes(status)) {
        return res.status(400).json({
          success: false,
          error: 'Invalid status'
        });
      }

      if (!Array.isArray(tags) || !tags.every(tag => typeof tag === 'string')) {
        return res.status(400).json({
          success: false,
          error: 'Tags must be an array of strings'
        });
      }

      if (typeof confidential !== 'boolean') {
        return res.status(400).json({
          success: false,
          error: 'confidential must be a boolean'
        });
      }

      if (typeof followUpRequired !== 'boolean') {
        return res.status(400).json({
          success: false,
          error: 'followUpRequired must be a boolean'
        });
      }

      if (followUpNotes !== undefined && typeof followUpNotes !== 'string') {
        return res.status(400).json({
          success: false,
          error: 'followUpNotes must be a string'
        });
      }

      if (followUpRequired && followUpDate && Number.isNaN(Date.parse(followUpDate))) {
        return res.status(400).json({
          success: false,
          error: 'Invalid followUpDate'
        });
      }

      const trimmedPatientInput = patientId.trim();
      const patient = mongoose.Types.ObjectId.isValid(trimmedPatientInput)
        ? await User.findById(trimmedPatientInput)
        : await User.findOne({ username: trimmedPatientInput });

      if (!patient) {
        return res.status(400).json({
          success: false,
          error: 'Patient not found. Please provide a valid patient ID or username.'
        });
      }

      if (patient.role !== 'patient') {
        return res.status(400).json({
          success: false,
          error: 'The specified user is not a patient'
        });
      }

      // If session is provided, verify it exists, belongs to the patient, and counselor is assigned (or admin)
      let validatedSessionId = null;
      if (sessionId !== undefined && sessionId !== null && sessionId !== '') {
        if (typeof sessionId !== 'string' || !mongoose.Types.ObjectId.isValid(sessionId)) {
          return res.status(400).json({
            success: false,
            error: 'Invalid session ID'
          });
        }

        const session = await Session.findById(sessionId);
        if (!session) {
          return res.status(400).json({
            success: false,
            error: 'Invalid session ID'
          });
        }

        if (!session.patientId || session.patientId.toString() !== patient._id.toString()) {
          return res.status(400).json({
            success: false,
            error: 'Session does not belong to the specified patient'
          });
        }

        const isAssignedCounselor = Boolean(
          session.helperId && session.helperId.toString() === counselorId.toString()
        );
        if (req.user.role !== 'admin' && !isAssignedCounselor) {
          return res.status(403).json({
            success: false,
            error: 'Not authorized to attach notes to an unassigned session'
          });
        }

        validatedSessionId = session._id;
      }

      const sanitizedTags = tags.map(tag => tag.trim()).filter(Boolean);

      const note = new Note({
        counselor: counselorId,
        patient: patient._id,
        session: validatedSessionId,
        title: title.trim(),
        content: content.trim(),
        type,
        priority,
        tags: sanitizedTags,
        confidential,
        followUpRequired,
        followUpDate: followUpRequired && followUpDate ? new Date(followUpDate) : null,
        followUpNotes: typeof followUpNotes === 'string' ? followUpNotes.trim().slice(0, 1000) : '',
        status
      });

      await note.save();

      await note.populate('patient', 'username email profile.firstName profile.lastName anonymousId preferences');
      if (validatedSessionId) {
        await note.populate('session', 'title helperType createdAt status');
      }

      res.status(201).json({
        success: true,
        message: 'Note created successfully',
        data: sanitizeNoteForResponse(note)
      });
    } catch (error) {
      console.error('Error creating note:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to create note'
      });
    }
  }
);

// Update a note
router.put('/:noteId',
  auth.authenticateToken,
  auth.requireCounselorOrAdmin,
  validation.validateObjectIdParam('noteId'),
  async (req, res) => {
    try {
      const { noteId } = req.params;
      const updates = req.body;

      const ownershipQuery = req.user.role === 'admin'
        ? { _id: noteId }
        : { _id: noteId, counselor: req.user._id };

      const note = await Note.findOne(ownershipQuery);

      if (!note) {
        return res.status(404).json({
          success: false,
          error: 'Note not found'
        });
      }

      const allowedUpdates = [
        'title', 'content', 'type', 'priority', 'tags',
        'confidential', 'followUpRequired', 'followUpDate', 'followUpNotes', 'status'
      ];

      for (const field of allowedUpdates) {
        if (updates[field] === undefined) continue;
        const val = updates[field];

        if (field === 'title') {
          if (typeof val !== 'string' || !val.trim() || val.trim().length > 200) {
            return res.status(400).json({ success: false, error: 'Title must be a non-empty string up to 200 characters' });
          }
          note.title = val.trim();
        } else if (field === 'content') {
          if (typeof val !== 'string' || !val.trim() || val.trim().length > 5000) {
            return res.status(400).json({ success: false, error: 'Content must be a non-empty string up to 5000 characters' });
          }
          note.content = val.trim();
        } else if (field === 'type') {
          if (typeof val !== 'string' || !VALID_NOTE_TYPES.includes(val)) {
            return res.status(400).json({ success: false, error: 'Invalid note type' });
          }
          note.type = val;
        } else if (field === 'priority') {
          if (typeof val !== 'string' || !VALID_PRIORITIES.includes(val)) {
            return res.status(400).json({ success: false, error: 'Invalid priority' });
          }
          note.priority = val;
        } else if (field === 'status') {
          if (typeof val !== 'string' || !VALID_STATUSES.includes(val)) {
            return res.status(400).json({ success: false, error: 'Invalid status' });
          }
          note.status = val;
        } else if (field === 'tags') {
          if (!Array.isArray(val) || !val.every(tag => typeof tag === 'string')) {
            return res.status(400).json({ success: false, error: 'Tags must be an array of strings' });
          }
          note.tags = val.map(tag => tag.trim()).filter(Boolean);
        } else if (field === 'confidential' || field === 'followUpRequired') {
          if (typeof val !== 'boolean') {
            return res.status(400).json({ success: false, error: `${field} must be a boolean` });
          }
          note[field] = val;
        } else if (field === 'followUpDate') {
          if (val === null) {
            note.followUpDate = null;
          } else if (typeof val !== 'string' || Number.isNaN(Date.parse(val))) {
            return res.status(400).json({ success: false, error: 'Invalid followUpDate' });
          } else {
            note.followUpDate = new Date(val);
          }
        } else if (field === 'followUpNotes') {
          if (typeof val !== 'string' || val.trim().length > 1000) {
            return res.status(400).json({ success: false, error: 'followUpNotes must be a string up to 1000 characters' });
          }
          note.followUpNotes = val.trim();
        }
      }

      await note.save();

      await note.populate('patient', 'username email profile.firstName profile.lastName anonymousId preferences');
      if (note.session) {
        await note.populate('session', 'title helperType createdAt status');
      }

      res.json({
        success: true,
        message: 'Note updated successfully',
        data: sanitizeNoteForResponse(note)
      });
    } catch (error) {
      console.error('Error updating note:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to update note'
      });
    }
  }
);

// Delete a note
router.delete('/:noteId',
  auth.authenticateToken,
  auth.requireCounselorOrAdmin,
  validation.validateObjectIdParam('noteId'),
  async (req, res) => {
    try {
      const { noteId } = req.params;
      const ownershipQuery = req.user.role === 'admin'
        ? { _id: noteId }
        : { _id: noteId, counselor: req.user._id };

      const note = await Note.findOneAndDelete(ownershipQuery);

      if (!note) {
        return res.status(404).json({
          success: false,
          error: 'Note not found'
        });
      }

      res.json({
        success: true,
        message: 'Note deleted successfully'
      });
    } catch (error) {
      console.error('Error deleting note:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to delete note'
      });
    }
  }
);

module.exports = router;
