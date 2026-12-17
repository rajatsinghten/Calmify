import crypto from 'node:crypto';
import express, { type RequestHandler } from 'express';
import rateLimit, { type Options } from 'express-rate-limit';
import type { Account, Accounts } from './accounts';

const authLimit = (windowMs: number, max: number, options: Partial<Options> = {}) => rateLimit({
  windowMs,
  max,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please try again later.' },
  ...options
});
const loginLimit = authLimit(15 * 60_000, Number(process.env.AUTH_RATE_LIMIT_MAX || 30), {
  skipSuccessfulRequests: true,
  requestWasSuccessful: (_req, res) => res.statusCode !== 401
});
const accountLoginLimit = authLimit(15 * 60_000, 5, {
  keyGenerator: req => crypto.createHash('sha256').update(req.body.email).digest('hex'),
  skipSuccessfulRequests: true,
  requestWasSuccessful: (_req, res) => res.statusCode !== 401
});
const registerLimit = authLimit(60 * 60_000, 10);
const anonymousLimit = authLimit(60 * 60_000, 20);
const refreshLimit = authLimit(15 * 60_000, 60);

const devErrorDetails = (error: unknown) => (
  process.env.NODE_ENV === 'development' && error instanceof Error ? error.message : undefined
);

const hashRefreshToken = (token: string) => (
  crypto.createHash('sha256').update(token).digest('hex')
);

const ALLOWED_PROFILE_FIELDS = ['firstName', 'lastName', 'age', 'bio', 'avatar'];
const ALLOWED_PREFERENCE_FIELDS = ['crisisAlerts', 'emailNotifications', 'anonymousMode'];

interface IdentityDependencies {
  accounts: Accounts;
  auth: { authenticateToken: RequestHandler; requireAdmin: RequestHandler };
  validation: {
    validate(rules: unknown): RequestHandler;
    validateRegistration: unknown;
    validateAdminRegistration: unknown;
    validateLogin: unknown;
    validateProfileUpdate: unknown;
  };
  jwt: {
    generateAccessToken(account: Account): string;
    generateRefreshToken(account: Account): string;
    verifyRefreshToken(token: string): { id: string; type: string; tokenVersion?: number };
    accessTokenLifetime(token: string): number;
  };
}

export function createIdentityRouter({ accounts, auth, validation, jwt }: IdentityDependencies) {
  const router = express.Router();

  // Register new patient user
  router.post('/register',
    registerLimit,
    validation.validate(validation.validateRegistration),
    async (req, res) => {
      try {
        const { username, email, password, role } = req.body;

        // Restrict self-registration to patient role only
        if (role !== undefined && role !== 'patient') {
          return res.status(400).json({
            error: 'Self-registration is only permitted for patient accounts'
          });
        }

        if (email.endsWith('@anonymous.temp')) {
          return res.status(400).json({ error: 'Please use a different email address' });
        }

        // Check if user already exists
        const existingUser = await accounts.exists(email, username);

        if (existingUser) {
          return res.status(400).json({
            error: 'An account with this email or username already exists'
          });
        }

        // Create new patient user
        const user = accounts.prepare({
          username,
          email,
          password,
          role: 'patient'
        });

        const token = jwt.generateAccessToken(user);
        const refreshToken = jwt.generateRefreshToken(user);
        user.refreshTokenHash = hashRefreshToken(refreshToken);

        await user.save();

        res.status(201).json({
          message: 'User registered successfully',
          user: user.toJSON(),
          token,
          refreshToken,
          role: user.role
        });
      } catch (error) {
        console.error('Registration error:', error);
        res.status(500).json({
          error: 'Registration failed',
          details: devErrorDetails(error)
        });
      }
    }
  );

  // Admin registration endpoint (only accessible by existing admins)
  router.post('/register-admin',
    auth.authenticateToken,
    auth.requireAdmin,
    validation.validate(validation.validateAdminRegistration),
    async (req, res) => {
      try {
        const {
          username,
          email,
          password,
          role = 'admin',
          profile = {},
          preferences = {}
        } = req.body;

        // Validate admin roles
        const adminRoles = ['admin', 'counselor'];
        if (!adminRoles.includes(role)) {
          return res.status(400).json({
            success: false,
            error: 'Invalid role. Only admin and counselor roles are allowed for admin registration'
          });
        }

        // Check if user already exists
        const existingUser = await accounts.exists(email, username);

        if (existingUser) {
          return res.status(400).json({
            success: false,
            error: 'User with this email or username already exists'
          });
        }

        // Create new admin/counselor user with extended profile
        const user = accounts.prepare({
          username,
          email,
          password,
          role,
          profile: {
            firstName: profile.firstName,
            lastName: profile.lastName,
            age: profile.age || 25,
            bio: profile.bio
          },
          preferences: {
            crisisAlerts: preferences.crisisAlerts !== false, // Default to true
            emailNotifications: preferences.emailNotifications !== false, // Default to true
            anonymousMode: false // Admins/counselors can't be anonymous
          },
          isActive: true
        });

        const token = jwt.generateAccessToken(user);
        const refreshToken = jwt.generateRefreshToken(user);
        user.refreshTokenHash = hashRefreshToken(refreshToken);

        await user.save();

        res.status(201).json({
          success: true,
          message: `${role.charAt(0).toUpperCase() + role.slice(1)} user registered successfully`,
          data: {
            user: user.toJSON(),
            tokens: {
              accessToken: token,
              refreshToken: refreshToken,
              expiresIn: 3600
            }
          }
        });
      } catch (error) {
        console.error('Admin registration error:', error);
        res.status(500).json({
          success: false,
          error: 'Admin registration failed',
          details: devErrorDetails(error)
        });
      }
    }
  );

  // User login with JWT token return
  router.post('/login',
    loginLimit,
    validation.validate(validation.validateLogin),
    accountLoginLimit,
    async (req, res) => {
      try {
        const { email, password } = req.body;

        // Find user by email
        const user = await accounts.findByEmail(email);
        if (!user) {
          return res.status(401).json({
            error: 'Invalid email or password'
          });
        }

        // Verify password before checking account status to avoid status enumeration
        const isPasswordValid = await user.comparePassword(password);
        if (!isPasswordValid) {
          return res.status(401).json({
            error: 'Invalid email or password'
          });
        }

        // Check account status uniformly after password verification
        const isSuspended = Boolean(user.suspendedUntil && user.suspendedUntil > new Date());
        if (!user.isActive || isSuspended) {
          return res.status(401).json({
            error: 'Invalid email or password'
          });
        }

        // Generate JWT tokens and persist refresh token hash
        const token = jwt.generateAccessToken(user);
        const refreshToken = jwt.generateRefreshToken(user);

        user.lastActive = new Date();
        user.isOnline = true;
        user.refreshTokenHash = hashRefreshToken(refreshToken);
        await user.save();

        res.json({
          message: 'Login successful',
          user: user.toJSON(),
          token,
          refreshToken,
          role: user.role
        });
      } catch (error) {
        console.error('Login error:', error);
        res.status(500).json({
          error: 'Login failed',
          details: devErrorDetails(error)
        });
      }
    }
  );

  // Anonymous patient login
  router.post('/anonymous',
    anonymousLimit,
    async (req, res) => {
      try {
        const { sessionId } = req.body || {};

        // Generate cryptographically secure unique anonymous credentials
        const anonymousId = `anon_${Date.now().toString(36)}_${crypto.randomBytes(8).toString('hex')}`;
        const anonymousUsername = `Anonymous_${crypto.randomBytes(4).toString('hex')}`;
        const randomPassword = crypto.randomBytes(24).toString('base64url');

        // Create temporary anonymous user
        const anonymousUser = accounts.prepare({
          username: anonymousUsername,
          email: `${anonymousId}@anonymous.temp`,
          password: randomPassword,
          role: 'patient',
          anonymousId,
          preferences: {
            anonymousMode: true,
            crisisAlerts: true,
            emailNotifications: false
          }
        });

        const token = jwt.generateAccessToken(anonymousUser);
        const refreshToken = jwt.generateRefreshToken(anonymousUser);
        anonymousUser.refreshTokenHash = hashRefreshToken(refreshToken);

        await anonymousUser.save();

        res.status(201).json({
          message: 'Anonymous session created',
          user: {
            _id: anonymousUser._id,
            anonymousId: anonymousUser.anonymousId,
            username: anonymousUser.username,
            role: anonymousUser.role,
            isAnonymous: true
          },
          token,
          refreshToken,
          sessionId: sessionId || null
        });
      } catch (error) {
        console.error('Anonymous login error:', error);
        res.status(500).json({
          error: 'Anonymous login failed',
          details: devErrorDetails(error)
        });
      }
    }
  );

  // JWT token verification middleware endpoint
  router.get('/verify',
    auth.authenticateToken,
    async (req, res) => {
      try {
        res.json({
          valid: true,
          user: req.user.toJSON(),
          role: req.user.role,
          isAnonymous: req.user.toJSON().isAnonymous,
          expiresIn: process.env.JWT_ACCESS_EXPIRES_IN || '1h'
        });
      } catch (error) {
        console.error('Token verification error:', error);
        res.status(500).json({
          error: 'Token verification failed',
          details: devErrorDetails(error)
        });
      }
    }
  );

  // Logout user and revoke active access & refresh tokens
  router.post('/logout',
    auth.authenticateToken,
    async (req, res) => {
      try {
        await accounts.revokeTokens(req.user._id);

        res.json({
          message: 'Logout successful'
        });
      } catch (error) {
        console.error('Logout error:', error);
        res.status(500).json({
          error: 'Logout failed',
          details: devErrorDetails(error)
        });
      }
    }
  );

  // Refresh token
  router.post('/refresh',
    refreshLimit,
    async (req, res) => {
      try {
        const { refreshToken } = req.body || {};

        if (!refreshToken) {
          return res.status(401).json({
            error: 'Refresh token required'
          });
        }

        if (typeof refreshToken !== 'string' || !refreshToken.trim()) {
          return res.status(401).json({
            error: 'Invalid refresh token format'
          });
        }

        const trimmedToken = refreshToken.trim();
        if (trimmedToken.split('.').length !== 3) {
          return res.status(401).json({
            error: 'Malformed refresh token - invalid structure'
          });
        }

        let decoded;
        try {
          decoded = jwt.verifyRefreshToken(trimmedToken);
        } catch (jwtError) {
          return res.status(401).json({
            error: 'Invalid refresh token',
            details: devErrorDetails(jwtError)
          });
        }

        if (decoded.type !== 'refresh') {
          return res.status(401).json({
            error: 'Invalid refresh token'
          });
        }

        const user = await accounts.findById(decoded.id);
        const isSuspended = Boolean(user?.suspendedUntil && user.suspendedUntil > new Date());
        if (!user || !user.isActive || isSuspended) {
          return res.status(401).json({
            error: 'Invalid refresh token'
          });
        }

        if ((decoded.tokenVersion ?? 0) !== (user.tokenVersion ?? 0)) {
          return res.status(401).json({
            error: 'Refresh token has been revoked'
          });
        }

        if (!user.refreshTokenHash) {
          return res.status(401).json({
            error: 'Invalid refresh token'
          });
        }

        const incomingHash = hashRefreshToken(trimmedToken);
        const storedBuffer = Buffer.from(user.refreshTokenHash, 'hex');
        const incomingBuffer = Buffer.from(incomingHash, 'hex');

        if (
          storedBuffer.length !== incomingBuffer.length ||
          !crypto.timingSafeEqual(storedBuffer, incomingBuffer)
        ) {
          return res.status(401).json({
            error: 'Invalid refresh token'
          });
        }

        // Rotate refresh token and issue new access token
        const newAccessToken = jwt.generateAccessToken(user);
        const newRefreshToken = jwt.generateRefreshToken(user);
        const newRefreshHash = hashRefreshToken(newRefreshToken);

        const rotated = await accounts.rotateRefreshToken(user, incomingHash, newRefreshHash);
        if (!rotated) {
          return res.status(401).json({ error: 'Invalid refresh token' });
        }

        res.json({
          token: newAccessToken,
          refreshToken: newRefreshToken,
          expiresIn: jwt.accessTokenLifetime(newAccessToken)
        });
      } catch (error) {
        console.error('Token refresh error:', error);
        res.status(503).json({
          error: 'Token refresh temporarily unavailable',
          details: devErrorDetails(error)
        });
      }
    }
  );

  // Get current user profile
  router.get('/me',
    auth.authenticateToken,
    async (req, res) => {
      try {
        res.json({
          user: req.user.toJSON()
        });
      } catch (error) {
        console.error('Get profile error:', error);
        res.status(500).json({
          error: 'Failed to get profile',
          details: devErrorDetails(error)
        });
      }
    }
  );

  // Update user profile (whitelisted fields only)
  router.put('/profile',
    auth.authenticateToken,
    validation.validate(validation.validateProfileUpdate),
    async (req, res) => {
      try {
        const { profile, preferences } = req.body;

        if (preferences && typeof preferences === 'object') {
          if (preferences.anonymousMode === true && req.user.role !== 'patient') {
            return res.status(403).json({
              error: 'Only patient accounts can enable anonymous mode'
            });
          }

          if (!req.user.preferences) {
            req.user.preferences = {};
          }

          for (const field of ALLOWED_PREFERENCE_FIELDS) {
            if (Object.prototype.hasOwnProperty.call(preferences, field)) {
              req.user.preferences[field] = preferences[field];
            }
          }
        }

        if (profile && typeof profile === 'object') {
          if (!req.user.profile) {
            req.user.profile = {};
          }

          for (const field of ALLOWED_PROFILE_FIELDS) {
            if (Object.prototype.hasOwnProperty.call(profile, field)) {
              req.user.profile[field] = profile[field];
            }
          }
        }

        await req.user.save();

        res.json({
          message: 'Profile updated successfully',
          user: req.user.toJSON()
        });
      } catch (error) {
        console.error('Profile update error:', error);
        res.status(500).json({
          error: 'Profile update failed',
          details: devErrorDetails(error)
        });
      }
    }
  );

  return router;
}
