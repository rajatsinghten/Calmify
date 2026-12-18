const crypto = require('crypto');

const levels = Object.freeze({ debug: 10, info: 20, warn: 30, error: 40, silent: Infinity });
const configuredLevel = process.env.LOG_LEVEL || (process.env.NODE_ENV === 'test' ? 'silent' : 'info');
const minimumLevel = levels[configuredLevel] ?? levels.info;

function write(level, event, fields = {}) {
  if (levels[level] < minimumLevel) return;
  const entry = JSON.stringify({
    timestamp: new Date().toISOString(),
    level,
    service: process.env.SERVICE_NAME || process.env.BACKEND_SERVICE || 'calmify-api',
    event,
    ...fields,
  });
  const output = level === 'error' ? console.error : level === 'warn' ? console.warn : console.log;
  output(entry);
}

const logger = Object.freeze({
  debug: (event, fields) => write('debug', event, fields),
  info: (event, fields) => write('info', event, fields),
  warn: (event, fields) => write('warn', event, fields),
  error: (event, fields) => write('error', event, fields),
});

function requestContext(req, res, next) {
  const suppliedRequestId = req.get('x-request-id');
  const requestId = suppliedRequestId && /^[a-zA-Z0-9._-]{1,128}$/.test(suppliedRequestId)
    ? suppliedRequestId
    : crypto.randomUUID();
  const startedAt = process.hrtime.bigint();

  req.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);
  res.on('finish', () => {
    logger.info('http.request.completed', {
      requestId,
      method: req.method,
      path: req.originalUrl.split('?')[0],
      statusCode: res.statusCode,
      durationMs: Number(process.hrtime.bigint() - startedAt) / 1e6,
    });
  });
  next();
}

function errorFields(error, req) {
  return {
    requestId: req?.requestId,
    method: req?.method,
    path: req?.originalUrl?.split('?')[0],
    statusCode: error.status || error.statusCode || 500,
    errorName: error.name,
    ...(process.env.NODE_ENV !== 'production' && { errorMessage: error.message, stack: error.stack }),
  };
}

module.exports = { logger, requestContext, errorFields };
