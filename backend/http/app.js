const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const mongoSanitize = require('express-mongo-sanitize');
const {
  proxyHops,
  apiVersion,
  apiPrefix,
  requestBodyLimit,
  rateLimits,
} = require('../config/runtime');
const { corsOriginValidator } = require('../config/cors');
const { logger, requestContext, errorFields } = require('../config/logger');
const { isMongoConnected } = require('../infrastructure/mongo');
const { createRateLimitStore } = require('../infrastructure/rate-limit-store');
const { mountRoutes } = require('./routes');

function createApp({
  isReady = isMongoConnected,
  beforeRoutes,
  mountApiRoutes = mountRoutes,
  delegatesAssistant = false,
} = {}) {
  const app = express();
  app.set('trust proxy', proxyHops);

  // Security middleware
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        scriptSrc: ["'self'"],
        imgSrc: ["'self'", "data:", "https:"],
      },
    },
  }));

  // General API rate limiting (no bypasses)
  const limiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: rateLimits.api,
    store: createRateLimitStore(`${process.env.BACKEND_SERVICE || 'api'}:api`),
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: 'Too many requests from this IP, please try again later.'
    }
  });

  // Dedicated rate limiting for AI chat endpoints
  const aiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: rateLimits.ai,
    store: createRateLimitStore(`${process.env.BACKEND_SERVICE || 'api'}:assistant-ai`),
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: 'Too many AI chat requests, please slow down.'
    }
  });

  app.use(cors({
    origin: corsOriginValidator,
    credentials: true,
    exposedHeaders: ['Retry-After', 'RateLimit-Limit', 'RateLimit-Remaining', 'RateLimit-Reset']
  }));

  app.use(requestContext);

  // Keep existing clients on /api while making the versioned surface an exact alias.
  // Rewriting before rate limits ensures both paths receive identical protection.
  app.use((req, res, next) => {
    const versionedPrefix = `${apiPrefix}/v${apiVersion}`;
    const path = req.path.toLowerCase();
    if (path !== versionedPrefix && !path.startsWith(`${versionedPrefix}/`)) {
      return next();
    }
    res.set('API-Version', apiVersion);
    req.url = `${apiPrefix}${req.url.slice(versionedPrefix.length)}`;
    next();
  });
  app.use(apiPrefix, (req, res, next) => {
    res.set('API-Version', apiVersion);
    next();
  });

  app.get(`${apiPrefix}/health`, (req, res) => {
    const ready = isReady();
    res.status(ready ? 200 : 503).json({
      status: ready ? 'ok' : 'unavailable',
      timestamp: new Date(),
      version: '1.0.0',
      environment: process.env.NODE_ENV || 'development',
      database: isMongoConnected() ? 'connected' : 'disconnected'
    });
  });

  app.use(apiPrefix, limiter);
  app.use(apiPrefix, (req, res, next) => {
    if (isReady()) return next();
    res.set('Retry-After', '5').status(503).json({ error: 'Database temporarily unavailable' });
  });
  // The assistant service enforces its own quota when requests are delegated
  // through a gateway; retaining this host limiter would charge one request twice.
  if (!delegatesAssistant) {
    app.use(`${apiPrefix}/ai`, aiLimiter);
    app.use(`${apiPrefix}/chatbot`, aiLimiter);
  }

  // Optional service gateway hook. It runs after shared API protections and
  // before parsing, so a proxy can stream requests without duplicate parsing.
  if (typeof beforeRoutes === 'function') app.use(beforeRoutes);

  // Body parsing & NoSQL injection sanitization middleware
  app.use(express.json({ limit: requestBodyLimit }));
  app.use(express.urlencoded({ extended: true, limit: requestBodyLimit }));
  app.use(mongoSanitize());

  app.get('/health', (req, res) => {
    res.json({
      status: 'ok',
      timestamp: new Date(),
      version: '1.0.0',
      environment: process.env.NODE_ENV || 'development'
    });
  });

  mountApiRoutes(app);

  // 404 handler
  app.use('*', (req, res) => {
    res.status(404).json({
      error: 'Route not found',
      path: req.originalUrl
    });
  });

  // Global error handler
  app.use((error, req, res, next) => {
    logger.error('http.request.failed', errorFields(error, req));

    if (error.code === 'CORS_NOT_ALLOWED') {
      return res.status(403).json({ error: 'Not allowed by CORS' });
    }

    res.status(error.status || 500).json({
      error: process.env.NODE_ENV === 'production'
        ? 'Internal server error'
        : error.message,
      ...(process.env.NODE_ENV === 'development' && { stack: error.stack })
    });
  });

  return app;
}

module.exports = { createApp };
