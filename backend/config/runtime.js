const port = process.env.PORT || 5001;
const mongoUri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/calmify';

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
}

module.exports = { port, mongoUri, proxyHops, validateStartupConfig };
