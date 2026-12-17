const jwt = require('jsonwebtoken');
const { User } = require('../models');

// Middleware to authenticate JWT token
const authenticateToken = async (req, res, next) => {
  try {
    if (!process.env.JWT_SECRET) {
      return res.status(500).json({
        error: 'Authentication configuration error'
      });
    }

    const authHeader = req.headers.authorization;
    const token = authHeader && authHeader.split(' ')[1]; // Bearer TOKEN

    if (!token) {
      return res.status(401).json({
        error: 'Access token required'
      });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    if (decoded.type !== 'access') {
      return res.status(401).json({
        error: 'Invalid token'
      });
    }

    const user = await User.findById(decoded.id).select('-password');

    if (!user) {
      return res.status(401).json({
        error: 'Invalid token - user not found'
      });
    }

    if ((decoded.tokenVersion ?? 0) !== (user.tokenVersion ?? 0)) {
      return res.status(401).json({
        error: 'Token has been revoked'
      });
    }

    if (!user.isActive || (user.suspendedUntil && user.suspendedUntil > new Date())) {
      return res.status(401).json({
        error: 'Account is suspended or inactive'
      });
    }

    req.user = user;
    next();
  } catch (error) {
    if (error.name === 'JsonWebTokenError') {
      return res.status(401).json({
        error: 'Invalid token'
      });
    } else if (error.name === 'TokenExpiredError') {
      return res.status(401).json({
        error: 'Token expired', code: 'ACCESS_TOKEN_EXPIRED'
      });
    }

    return res.status(500).json({
      error: 'Authentication error'
    });
  }
};

// Middleware to check user roles (supports both spread and array arguments defensively)
const requireRole = (...roles) => {
  const allowedRoles = roles.flat();
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        error: 'Authentication required'
      });
    }

    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        error: 'Insufficient permissions'
      });
    }

    next();
  };
};

// Middleware for counselor access only
const requireCounselor = requireRole('counselor');

// Middleware for counselor or admin access
const requireCounselorOrAdmin = requireRole('counselor', 'admin');

// Middleware for admin access only
const requireAdmin = requireRole('admin');

// Optional authentication - user might or might not be logged in
const optionalAuth = async (req, res, next) => {
  try {
    if (!process.env.JWT_SECRET) {
      req.user = null;
      return next();
    }

    const authHeader = req.headers.authorization;
    const token = authHeader && authHeader.split(' ')[1];

    if (!token) {
      req.user = null;
      return next();
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    if (decoded.type !== 'access') {
      req.user = null;
      return next();
    }

    const user = await User.findById(decoded.id).select('-password');

    const isValidUser = Boolean(
      user &&
      user.isActive &&
      !(user.suspendedUntil && user.suspendedUntil > new Date()) &&
      (decoded.tokenVersion ?? 0) === (user.tokenVersion ?? 0)
    );

    req.user = isValidUser ? user : null;
    next();
  } catch (error) {
    req.user = null;
    next();
  }
};

module.exports = {
  authenticateToken,
  requireRole,
  requireCounselor,
  requireCounselorOrAdmin,
  requireAdmin,
  optionalAuth
};
