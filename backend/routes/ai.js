const { requireKnowledgeScope } = require('../infrastructure/rag/knowledgeMemberships');
const { care } = require('../infrastructure/repositories/care');
const { safety } = require('../infrastructure/repositories/safety');
const express = require('express');
const mongoose = require('mongoose');
const rateLimit = require('express-rate-limit');
const { createRateLimitStore } = require('../infrastructure/rate-limit-store');
const OpenAI = require('openai');
const { auth } = require('../utils');
const { AIChat } = require('../models');
const crisisDetection = require('../utils/crisisDetection');
const { redactPII, validateAIOutput } = require('../utils/aiChatbot');
const { ragService, withKnowledgeContext } = require('../services/ragService');
const { logger } = require('../config/logger');

const router = express.Router();

// Per-user rate limiter for AI chat requests
const aiChatLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 20,
  // This is a per-user assistant policy. Its namespace is deliberately
  // separate from the gateway's broad /api limiter.
  store: createRateLimitStore(`${process.env.BACKEND_SERVICE || 'ai-orchestration'}:chat-per-user`),
  keyGenerator: (req) => req.user?.id?.toString() || req.ip,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: 'Too many AI chat requests. Please wait a moment before sending another message.'
  }
});

// Initialize Groq AI client (OpenAI compatible) with bounded timeout
const initializeGroq = () => {
  try {
    if (!process.env.GROQ_API_KEY) {
      console.log('Groq API Key not found, using fallback responses');
      return null;
    }

    const client = new OpenAI({
      apiKey: process.env.GROQ_API_KEY,
      baseURL: 'https://api.groq.com/openai/v1',
      timeout: 20000
    });

    console.log('✅ Groq AI client initialized for chatbot');
    return client;
  } catch (error) {
    console.error('Failed to initialize Groq AI client:', error.message);
    return null;
  }
};

const groqClient = initializeGroq();

// Psychology expert system prompt
const PSYCHOLOGY_EXPERT_PROMPT = `You are Calmify’s AI assistant. Identify yourself as AI and never claim to be a clinician or to have contacted a person. You specialize in cognitive behavioral therapy, mindfulness-based interventions, and crisis intervention.

Your role is to:
- Provide empathetic, non-judgmental support and active listening
- Offer evidence-based coping strategies and therapeutic techniques
- Help users understand their emotions and thought patterns
- Provide psychoeducation about mental health conditions
- Guide users through mindfulness and grounding exercises
- Recognize crisis situations and provide appropriate resources
- Encourage professional help when needed

IMPORTANT GUIDELINES:
- Always be warm, empathetic, and understanding
- Validate emotions and normalize mental health struggles
- Provide specific, actionable advice and coping strategies
- Keep responses concise but meaningful (2-4 sentences typically)
- NEVER diagnose or prescribe medication
- Always prioritize user safety and well-being
- If someone mentions self-harm, suicide, or crisis, immediately provide crisis resources
- Encourage professional therapy for ongoing support
- Use person-first language and avoid stigmatizing terms
- Remember details from the conversation to build rapport

Crisis Resources to provide when needed:
- National Suicide Prevention Lifeline: 988
- Crisis Text Line: Text HOME to 741741
- Emergency Services: 911
- SAMHSA National Helpline: 1-800-662-4357

Remember: You're here to provide support, hope, and practical tools for mental wellness.`;

// Psychology expert chatbot endpoint
router.post('/chat',
  auth.authenticateToken,
  requireKnowledgeScope,
  aiChatLimiter,
  async (req, res) => {
    try {
      const { message, conversationId } = req.body;
      const userId = req.user.id;

      if (typeof message !== 'string') {
        return res.status(400).json({
          success: false,
          error: 'Message must be a string'
        });
      }

      const trimmedMessage = message.trim();
      if (trimmedMessage.length < 1 || trimmedMessage.length > 2000) {
        return res.status(400).json({
          success: false,
          error: 'Message must be between 1 and 2000 characters'
        });
      }

      if (conversationId !== undefined && conversationId !== null) {
        if (typeof conversationId !== 'string' || !mongoose.Types.ObjectId.isValid(conversationId)) {
          return res.status(400).json({
            success: false,
            error: 'Invalid conversationId'
          });
        }
      }

      // Find existing chat or create new one
      let chat;
      if (conversationId) {
        chat = await AIChat.findOne({ _id: conversationId, ...AIChat.scope(userId, req.knowledgeTenant) });
        if (!chat) {
          return res.status(404).json({
            success: false,
            error: 'Chat not found'
          });
        }
      } else {
        chat = await AIChat.getActiveChat(userId, req.knowledgeTenant);
        if (!chat) {
          chat = await AIChat.createNewChat(userId, undefined, req.knowledgeTenant);
        }
      }

      // Add user message to chat
      await chat.addMessage('user', trimmedMessage);

      // CRISIS DETECTION FIRST - Before AI processing
      const crisisAnalysis = crisisDetection.analyzeMessageForCrisis(trimmedMessage);
      const crisisDetected = crisisAnalysis.isCrisis;

      let counselorRequestAvailable = false;
      if (crisisDetected) {
        console.log('🚨 Crisis detected in AI chat:', {
          chatId: chat._id,
          userId,
          severity: crisisAnalysis.severity,
          confidence: crisisAnalysis.confidence
        });

        try {
          const alert = await crisisDetection.createCrisisAlert(
            null,
            userId,
            null,
            crisisAnalysis
          );

          await safety.patchAlert(String(alert._id), {
            type: 'ai-detection',
            'metadata.aiChatId': String(chat._id)
          });
          alert.type = 'ai-detection';

          if (typeof crisisDetection.sendEmergencyNotifications === 'function') {
            await crisisDetection.sendEmergencyNotifications(alert, req.app.get('io'));
          }

          if (
            crisisAnalysis.severity === 'critical' &&
            typeof crisisDetection.createCriticalCounselorRequest === 'function'
          ) {
            const crisisSession = await crisisDetection.createCriticalCounselorRequest(alert);
            counselorRequestAvailable = Boolean(crisisSession);
          }

        } catch (crisisError) {
          console.error('❌ Error processing crisis alert in AI chat:', crisisError);
        }
      }

      // Get recent conversation history for AI context
      const recentMessages = chat.getRecentMessages(20);

      let responseText;
      let isAIGenerated = false;
      let citations = [];
      let ragDegraded = false;
      let retrievalMode;
      const generationStartedAt = process.hrtime.bigint();
      let generationOutcome = 'provider-disabled';

      // Try Groq AI first (redacting direct PII and validating output safety)
      if (groqClient) {
        try {
          // Crisis handling takes precedence over knowledge retrieval.
          const knowledge = !crisisDetected && process.env.RAG_ENABLED !== 'false'
            ? await ragService.retrieveContext({ query: trimmedMessage, tenantId: req.knowledgeTenant })
            : null;
          ragDegraded = knowledge?.degraded ?? false;
          const messages = [
            {
              role: 'system',
              content: withKnowledgeContext(PSYCHOLOGY_EXPERT_PROMPT, knowledge)
            }
          ];

          const contextMessages = recentMessages.slice(-10);
          for (const msg of contextMessages) {
            messages.push({
              role: msg.role,
              content: redactPII(msg.content)
            });
          }

          const response = await groqClient.chat.completions.create({
            model: process.env.GROQ_MODEL || 'llama-3.1-8b-instant',
            messages,
            max_tokens: 400,
            temperature: 0.7,
            top_p: 0.9
          });

          const rawAIResponse = response.choices[0]?.message?.content;
          const validated = validateAIOutput(rawAIResponse, {
            isCrisis: crisisDetected,
            originalMessage: trimmedMessage
          });

          if (validated.safe) {
            generationOutcome = 'generated';
            responseText = validated.text;
            isAIGenerated = true;
            citations = knowledge?.citations ?? [];
            if (citations.length) retrievalMode = knowledge.retrievalMode;
          } else {
            generationOutcome = 'output-rejected';
          }
        } catch {
          generationOutcome = 'provider-error';
          responseText = null;
        }
      }

      logger.info('assistant.chat.generation', {
        requestId: req.requestId, outcome: generationOutcome, retrievalMode, ragDegraded,
        durationMs: Number(process.hrtime.bigint() - generationStartedAt) / 1e6,
        sourceCount: citations.length
      });

      // Fallback to rule-based responses if AI fails or output fails safety check
      if (!responseText) {
        responseText = generateFallbackResponse(trimmedMessage);
      }

      // Add crisis response to the bot's message if crisis was detected
      if (crisisDetected && crisisAnalysis.severity === 'critical') {
        const crisisResponse = "\n\n🚨 I'm very concerned about what you've shared. I want to connect you with professional help right away. If this is an immediate emergency, please call 911 or the crisis hotline at 988. Let me help you request a counselor session for immediate support.";
        responseText += crisisResponse;
      } else if (crisisDetected && crisisAnalysis.severity === 'high') {
        const crisisResponse = "\n\n⚠️ I'm concerned about what you've shared. Professional support is available if you need it. If this becomes urgent, please call 911 or the crisis hotline at 988. You're not alone in this.";
        responseText += crisisResponse;
      }

      // Add bot response to chat with crisis information
      await chat.addMessage('assistant', responseText, crisisDetected, citations.length ? citations : undefined);

      res.json({
        success: true,
        data: {
          response: responseText,
          conversationId: chat._id,
          isAIGenerated,
          citations,
          ragDegraded,
          ...(retrievalMode ? { retrievalMode } : {}),
          crisisDetected,
          crisisInfo: crisisDetected ? {
            severity: crisisAnalysis.severity,
            confidence: Math.round(crisisAnalysis.confidence * 100),
            redirectToCounselor: crisisAnalysis.severity === 'critical',
            counselorRequestAvailable
          } : null,
          timestamp: new Date().toISOString(),
          title: chat.title
        }
      });
    } catch (error) {
      console.error('Chat error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to generate response',
        details: process.env.NODE_ENV === 'development' ? error.message : undefined
      });
    }
  }
);

// Fallback responses for when AI is unavailable
const generateFallbackResponse = (message) => {
  const text = message.toLowerCase();

  const crisisAnalysis = crisisDetection.analyzeMessageForCrisis(message);
  if (crisisAnalysis.isCrisis) {
    if (crisisAnalysis.severity === 'critical') {
      return "I'm very concerned about what you've shared with me. Your life has value and there are people who want to help. For immediate help: National Suicide Prevention Lifeline at 988, Crisis Text Line by texting HOME to 741741, or call 911 if you're in immediate danger. You don't have to go through this alone.";
    }
    return "I'm concerned about what you've shared, and I want you to know that support is available. In the meantime, if you need immediate support: 988 for crisis support, or text HOME to 741741. You matter, and there are people who care about you.";
  }

  if (text.includes('hello') || text.includes('hi') || text.match(/^(good morning|good afternoon|good evening)/)) {
    return "Hello! I'm Calmify’s AI assistant, and I'm here to support you. It takes courage to reach out, and I'm glad you're here. How are you feeling today, and what would you like to talk about?";
  }

  if (text.includes('depressed') || text.includes('sad') || text.includes('hopeless') || text.includes('empty')) {
    return "I hear that you're going through a really difficult time, and I want you to know that your feelings are completely valid. Depression can make everything feel overwhelming, but you're not alone in this. Can you tell me a bit more about what's been weighing on your mind lately?";
  }

  if (text.includes('anxious') || text.includes('worried') || text.includes('panic') || text.includes('stressed')) {
    return "Anxiety can feel incredibly overwhelming, and I want you to know that what you're experiencing is real and valid. Let's take this one step at a time. First, try taking a slow, deep breath with me. Would you like to try a simple grounding technique, or would you prefer to talk about what's been causing these anxious feelings?";
  }

  if (text.includes('stressed') || text.includes('overwhelmed') || text.includes('pressure')) {
    return "It sounds like you're carrying a heavy load right now, and that's really challenging. Stress can affect us both mentally and physically. Let's work together to find some ways to help you feel more balanced. What's been your biggest source of stress lately?";
  }

  if (text.includes('sleep') || text.includes('insomnia') || text.includes('tired')) {
    return "Sleep difficulties can really impact our mental health and daily functioning. This is very common, especially when we're dealing with stress or emotional challenges. Can you tell me more about your sleep patterns? Are you having trouble falling asleep, staying asleep, or both?";
  }

  if (text.includes('relationship') || text.includes('family') || text.includes('friend') || text.includes('partner')) {
    return "Relationships can be both a source of great joy and significant stress. It sounds like you might be navigating some challenges in this area. Healthy relationships require communication, boundaries, and mutual respect. Would you like to share more about what's happening in your relationships?";
  }

  if (text.includes('therapy') || text.includes('therapist') || text.includes('counselor') || text.includes('help')) {
    return "Seeking help is actually a sign of strength and self-awareness. Therapy can provide you with personalized tools and support to navigate life's challenges. While I can offer support and coping strategies, working with a licensed therapist can provide deeper, ongoing care. Would you like some guidance on finding a therapist or would you like to explore some coping strategies we can work on together?";
  }

  return "Thank you for sharing that with me. I can hear that this is important to you, and I want to make sure I understand what you're going through. Your feelings and experiences matter. Can you tell me a bit more about what's on your mind or how you've been feeling lately?";
};

// Get user's chat history
router.get('/chats',
  auth.authenticateToken,
  requireKnowledgeScope,
  async (req, res) => {
    try {
      const userId = req.user.id;
      const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));

      const chats = await AIChat.getUserChatHistory(userId, limit, req.knowledgeTenant);

      res.json({
        success: true,
        data: chats
      });
    } catch (error) {
      console.error('Get chat history error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to get chat history'
      });
    }
  }
);

// Create new chat
router.post('/chats/new',
  auth.authenticateToken,
  requireKnowledgeScope,
  async (req, res) => {
    try {
      const userId = req.user.id;
      const { title } = req.body;

      if (title !== undefined && (typeof title !== 'string' || title.length > 200)) {
        return res.status(400).json({
          success: false,
          error: 'Title must be a string up to 200 characters'
        });
      }

      const chat = await AIChat.createNewChat(userId, title, req.knowledgeTenant);

      res.json({
        success: true,
        data: {
          id: chat._id,
          title: chat.title,
          createdAt: chat.createdAt
        }
      });
    } catch (error) {
      console.error('Create new chat error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to create new chat'
      });
    }
  }
);

// Get specific chat with messages
router.get('/chats/:chatId',
  auth.authenticateToken,
  requireKnowledgeScope,
  async (req, res) => {
    try {
      const userId = req.user.id;
      const { chatId } = req.params;

      if (!mongoose.Types.ObjectId.isValid(chatId)) {
        return res.status(400).json({
          success: false,
          error: 'Invalid chatId'
        });
      }

      const chat = await AIChat.findOne({ _id: chatId, ...AIChat.scope(userId, req.knowledgeTenant) });

      if (!chat) {
        return res.status(404).json({
          success: false,
          error: 'Chat not found'
        });
      }

      res.json({
        success: true,
        data: {
          id: chat._id,
          title: chat.title,
          messages: chat.messages,
          crisisDetected: chat.crisisDetected,
          createdAt: chat.createdAt,
          lastMessageAt: chat.lastMessageAt
        }
      });
    } catch (error) {
      console.error('Get chat error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to get chat'
      });
    }
  }
);

// Get active chat
router.get('/chats/active/current',
  auth.authenticateToken,
  requireKnowledgeScope,
  async (req, res) => {
    try {
      const userId = req.user.id;

      const chat = await AIChat.getActiveChat(userId, req.knowledgeTenant);

      res.json({
        success: true,
        data: chat || null
      });
    } catch (error) {
      console.error('Get active chat error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to get active chat'
      });
    }
  }
);

// Close chat session
router.patch('/chats/:chatId/close',
  auth.authenticateToken,
  requireKnowledgeScope,
  async (req, res) => {
    try {
      const userId = req.user.id;
      const { chatId } = req.params;

      if (!mongoose.Types.ObjectId.isValid(chatId)) {
        return res.status(400).json({
          success: false,
          error: 'Invalid chatId'
        });
      }

      const chat = await AIChat.findOne({ _id: chatId, ...AIChat.scope(userId, req.knowledgeTenant) });

      if (!chat) {
        return res.status(404).json({
          success: false,
          error: 'Chat not found'
        });
      }

      await chat.markInactive();

      res.json({
        success: true,
        data: {
          id: chat._id,
          title: chat.title,
          isActive: chat.isActive
        }
      });
    } catch (error) {
      console.error('Close chat error:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to close chat'
      });
    }
  }
);

module.exports = router;
