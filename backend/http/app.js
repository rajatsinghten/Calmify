const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const mongoSanitize = require('express-mongo-sanitize');
const { proxyHops } = require('../config/runtime');
const { corsOriginValidator } = require('../config/cors');
const { isMongoConnected } = require('../infrastructure/mongo');
const { mountRoutes } = require('./routes');

function createApp({ isReady = isMongoConnected } = {}) {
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
    max: parseInt(process.env.API_RATE_LIMIT_MAX || '1000', 10),
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: 'Too many requests from this IP, please try again later.'
    }
  });

  // Dedicated rate limiting for AI chat endpoints
  const aiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: parseInt(process.env.AI_RATE_LIMIT_MAX || '60', 10),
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

  app.get('/api/health', (req, res) => {
    const ready = isReady();
    res.status(ready ? 200 : 503).json({
      status: ready ? 'ok' : 'unavailable',
      timestamp: new Date(),
      version: '1.0.0',
      environment: process.env.NODE_ENV || 'development',
      database: isMongoConnected() ? 'connected' : 'disconnected'
    });
  });

  app.use('/api', limiter);
  app.use('/api', (req, res, next) => {
    if (isReady()) return next();
    res.set('Retry-After', '5').status(503).json({ error: 'Database temporarily unavailable' });
  });
  app.use('/api/ai', aiLimiter);
  app.use('/api/chatbot', aiLimiter);

  // Body parsing & NoSQL injection sanitization middleware
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));
  app.use(mongoSanitize());

  app.get('/health', (req, res) => {
    res.json({
      status: 'ok',
      timestamp: new Date(),
      version: '1.0.0',
      environment: process.env.NODE_ENV || 'development'
    });
  });

  mountRoutes(app);

  // 404 handler
  app.use('*', (req, res) => {
    res.status(404).json({
      error: 'Route not found',
      path: req.originalUrl
    });
  });

  // Global error handler
  app.use((error, req, res, next) => {
    console.error('Global error handler:', error);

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
