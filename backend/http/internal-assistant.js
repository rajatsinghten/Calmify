const crypto = require('crypto');
const express = require('express');
const { validateRequest, validateResponse } = require('../infrastructure/assistant-client');

function hasValidToken(received, expected) {
  if (typeof received !== 'string' || !expected) return false;
  const receivedValue = Buffer.from(received);
  const expectedValue = Buffer.from(expected);
  return receivedValue.length === expectedValue.length && crypto.timingSafeEqual(receivedValue, expectedValue);
}

function readBearerToken(header) {
  const match = typeof header === 'string' && /^Bearer\s+(.+)$/i.exec(header);
  return match?.[1];
}

function createInternalAssistantRouter({ generateAIResponse, token = process.env.ASSISTANT_INTERNAL_TOKEN } = {}) {
  if (typeof generateAIResponse !== 'function') throw new TypeError('generateAIResponse must be a function');
  if (typeof token !== 'string' || token.length < 16) {
    throw new Error('ASSISTANT_INTERNAL_TOKEN must contain at least 16 characters');
  }

  const router = express.Router();
  router.post('/internal/v1/realtime-response', async (req, res) => {
    const suppliedToken = readBearerToken(req.get('authorization')) || req.get('x-internal-token');
    if (!hasValidToken(suppliedToken, token)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    try {
      const { message, session, user } = validateRequest(req.body);
      const result = await generateAIResponse(message, session, user);
      return res.status(200).json(validateResponse(result));
    } catch (error) {
      if (error instanceof TypeError) {
        return res.status(400).json({ error: 'Invalid assistant request' });
      }
      return res.status(502).json({ error: 'Assistant generation failed' });
    }
  });
  return router;
}

module.exports = { createInternalAssistantRouter, hasValidToken };
