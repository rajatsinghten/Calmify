const crypto = require('crypto');
const jwt = require('jsonwebtoken');

const getAccessSecret = () => {
  if (!process.env.JWT_SECRET) {
    throw new Error('JWT_SECRET environment variable is required');
  }
  return process.env.JWT_SECRET;
};

const getRefreshSecret = () => {
  if (!process.env.JWT_REFRESH_SECRET) {
    throw new Error('JWT_REFRESH_SECRET environment variable is required');
  }
  return process.env.JWT_REFRESH_SECRET;
};

const generateToken = (payload, options = {}) => {
  return jwt.sign(payload, getAccessSecret(), {
    expiresIn: options.expiresIn || process.env.JWT_ACCESS_EXPIRES_IN || '1h'
  });
};

const verifyToken = (token) => {
  return jwt.verify(token, getAccessSecret());
};

const generateAccessToken = (user) => {
  return jwt.sign(
    {
      id: user._id,
      email: user.email,
      role: user.role,
      type: 'access',
      tokenVersion: user.tokenVersion ?? 0
    },
    getAccessSecret(),
    {
      expiresIn: process.env.JWT_ACCESS_EXPIRES_IN || '1h'
    }
  );
};

const generateRefreshToken = (user) => {
  return jwt.sign(
    {
      id: user._id,
      type: 'refresh',
      jti: crypto.randomUUID(),
      tokenVersion: user.tokenVersion ?? 0
    },
    getRefreshSecret(),
    {
      expiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '7d'
    }
  );
};

const verifyRefreshToken = (token) => {
  const decoded = jwt.verify(token, getRefreshSecret());
  if (decoded.type !== 'refresh') {
    throw new jwt.JsonWebTokenError('Invalid refresh token type');
  }
  return decoded;
};

module.exports = {
  accessTokenLifetime: (token) => {
    const { exp, iat } = jwt.decode(token);
    return exp - iat;
  },
  generateToken,
  verifyToken,
  generateAccessToken,
  generateRefreshToken,
  verifyRefreshToken
};
