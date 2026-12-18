function positiveInteger(name, fallback) {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
  return value;
}

const port = positiveInteger('PORT', 5001);
const mongoUri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/calmify';
const apiVersion = '1';
const apiPrefix = '/api';
const requestBodyLimit = process.env.REQUEST_BODY_LIMIT || '1mb';
const rateLimits = Object.freeze({
  api: positiveInteger('API_RATE_LIMIT_MAX', 1000),
  ai: positiveInteger('AI_RATE_LIMIT_MAX', 60),
  auth: positiveInteger('AUTH_RATE_LIMIT_MAX', 30),
});

const proxyHops = Number(process.env.TRUST_PROXY_HOPS ?? (process.env.NODE_ENV === 'production' ? 1 : 0));
if (!Number.isSafeInteger(proxyHops) || proxyHops < 0) {
  throw new Error('TRUST_PROXY_HOPS must be a nonnegative integer');
}

function validateStartupConfig() {
  if (!process.env.JWT_SECRET || !process.env.JWT_REFRESH_SECRET ||
      process.env.JWT_SECRET === process.env.JWT_REFRESH_SECRET) {
    throw new Error('Configure distinct JWT_SECRET and JWT_REFRESH_SECRET values');
  }
  if (process.env.NODE_ENV === 'production' && !process.env.MONGODB_URI) {
    throw new Error('MONGODB_URI must be configured in production');
  }
  if (!/^mongodb(\+srv)?:\/\//.test(mongoUri)) {
    throw new Error('MONGODB_URI must use mongodb:// or mongodb+srv://');
  }
}

module.exports = {
  port,
  mongoUri,
  proxyHops,
  apiVersion,
  apiPrefix,
  requestBodyLimit,
  rateLimits,
  validateStartupConfig,
};
