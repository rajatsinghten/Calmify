const { logger } = require('./logger');

const defaultAllowedOrigins = [
  'https://calmify-tau.vercel.app',
  'http://localhost:3000',
  'http://localhost:8080',
  'http://localhost:8081',
  'http://localhost:5173',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:8080',
  'http://127.0.0.1:8081',
  'http://127.0.0.1:5173'
];

const normalizeOrigin = (origin) => origin.trim().replace(/\/+$/, '');

const parseEnvOrigins = (value) => {
  if (!value) return [];
  return value.split(',')
    .map(normalizeOrigin)
    .filter(origin => origin && origin !== '*');
};

const getAllowedOrigins = () => {
  const allowedOrigins = new Set(defaultAllowedOrigins);
  // Add origins from environment variables (never allow wildcard '*' with credentials)
  for (const origin of parseEnvOrigins(process.env.ALLOWED_ORIGINS)) {
    allowedOrigins.add(origin);
  }
  for (const origin of parseEnvOrigins(process.env.SOCKET_ORIGIN)) {
    allowedOrigins.add(origin);
  }
  return allowedOrigins;
};

const corsOriginValidator = (origin, callback) => {
  if (!origin) return callback(null, true);
  const normalizedOrigin = normalizeOrigin(origin);
  if (getAllowedOrigins().has(normalizedOrigin)) {
    return callback(null, true);
  }
  if (
    ['development', 'test'].includes(process.env.NODE_ENV) &&
    /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(normalizedOrigin)
  ) {
    return callback(null, true);
  }
  logger.warn('cors.origin.rejected', { origin: normalizedOrigin });
  const error = new Error('Not allowed by CORS');
  error.status = 403;
  error.code = 'CORS_NOT_ALLOWED';
  return callback(error);
};

module.exports = { corsOriginValidator, getAllowedOrigins, normalizeOrigin };
