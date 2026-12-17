const jwt = require('jsonwebtoken');
const User = require('../models/User');
const { extractTokenFromHeader } = require('../utils/security');

const LAST_ACTIVE_THROTTLE_MS = 60 * 1000;

/**
 * Throttled atomic update of user.lastActive (avoids per-request user.save() races)
 */
const touchLastActive = async (user) => {
  const now = Date.now();
  const lastActiveMs = user.lastActive ? new Date(user.lastActive).getTime() : 0;
  if (now - lastActiveMs > LAST_ACTIVE_THROTTLE_MS) {
    const updatedAt = new Date(now);
    user.lastActive = updatedAt;
    await User.updateOne({ _id: user._id }, { $set: { lastActive: updatedAt } });
  }
};

/**
 * Authentication Middleware
 * Verifies JWT tokens and extracts user information
 */

/**
 * Middleware to verify JWT token and authenticate user
 */
const authenticateToken = async (req, res, next) => {
  try {
    if (!process.env.JWT_SECRET) {
      return res.status(500).json({
        success: false,
        message: 'Authentication configuration error',
        error: 'AUTH_CONFIG_ERROR'
      });
    }

    const authHeader = req.headers.authorization;
    const token = extractTokenFromHeader(authHeader);

    if (!token) {
      return res.status(401).json({
        success: false,
        message: 'Access token is required',
        error: 'NO_TOKEN'
      });
    }

    // Verify token
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    if (decoded.type !== 'access') {
      return res.status(401).json({
        success: false,
        message: 'Invalid token type',
        error: 'INVALID_TOKEN_TYPE'
      });
    }

    // Get user from database
    const user = await User.findById(decoded.id).select('-password');

    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'User not found',
        error: 'USER_NOT_FOUND'
      });
    }

    if ((decoded.tokenVersion ?? 0) !== (user.tokenVersion ?? 0)) {
      return res.status(401).json({
        success: false,
        message: 'Token has been revoked',
        error: 'REVOKED_TOKEN'
      });
    }

    if (!user.isActive) {
      return res.status(401).json({
        success: false,
        message: 'Account is deactivated',
        error: 'ACCOUNT_DEACTIVATED'
      });
    }

    if (user.suspendedUntil && user.suspendedUntil > new Date()) {
      return res.status(401).json({
        success: false,
        message: 'Account is suspended',
        error: 'ACCOUNT_SUSPENDED'
      });
    }

    // Throttled atomic lastActive update (> 60s old)
    await touchLastActive(user);

    // Attach user to request object
    req.user = user;
    req.token = token;
    req.tokenData = decoded;

    next();
  } catch (error) {
    if (error.name === 'JsonWebTokenError') {
      return res.status(401).json({
        success: false,
        message: 'Invalid token',
        error: 'INVALID_TOKEN'
      });
    }

    if (error.name === 'TokenExpiredError') {
      return res.status(401).json({
        success: false,
        message: 'Token has expired',
        error: 'EXPIRED_TOKEN'
      });
    }

    console.error('Authentication error:', error);
    return res.status(500).json({
      success: false,
      message: 'Authentication failed',
      error: 'AUTH_ERROR'
    });
  }
};

/**
 * Optional authentication middleware
 * Attaches user if token is valid, but doesn't require authentication
 */
const optionalAuth = async (req, res, next) => {
  try {
    if (!process.env.JWT_SECRET) {
      req.user = null;
      return next();
    }

    const authHeader = req.headers.authorization;
    const token = extractTokenFromHeader(authHeader);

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

    const isValid = Boolean(
      user &&
      user.isActive &&
      !(user.suspendedUntil && user.suspendedUntil > new Date()) &&
      (decoded.tokenVersion ?? 0) === (user.tokenVersion ?? 0)
    );

    if (isValid) {
      req.user = user;
      req.token = token;
      req.tokenData = decoded;

      await touchLastActive(user);
    } else {
      req.user = null;
    }

    next();
  } catch (error) {
    // Don't fail for optional auth - just continue without user
    req.user = null;
    next();
  }
};

/**
 * Anonymous authentication middleware
 * Requires a valid signed JWT (e.g., issued by /api/auth/anonymous);
 * unsigned x-anonymous-id headers are rejected.
 */
const allowAnonymous = async (req, res, next) => {
  return authenticateToken(req, res, (err) => {
    if (err) {
      return next(err);
    }
    if (req.user) {
      req.isAnonymous = Boolean(req.user.anonymousId || req.user.preferences?.anonymousMode);
    }
    next();
  });
};

module.exports = {
  authenticateToken,
  optionalAuth,
  allowAnonymous
};
