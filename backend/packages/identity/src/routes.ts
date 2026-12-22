import crypto from 'node:crypto';
import express, { type RequestHandler } from 'express';
import rateLimit, { MemoryStore, type Options, type Store } from 'express-rate-limit';
import type { Account, Accounts } from './accounts';

type RateLimitStoreFactory = (namespace: string) => Store;

const authLimit = (storeFactory: RateLimitStoreFactory | undefined, namespace: string, windowMs: number, max: number, options: Partial<Options> = {}) => rateLimit({
  windowMs,
  max,
  // Packages remain independently runnable: host applications opt into the
  // distributed store; isolated package usage remains in-memory.
  store: storeFactory ? storeFactory(namespace) : new MemoryStore(),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please try again later.' },
  ...options
});

const devErrorDetails = (error: unknown) => (
  process.env.NODE_ENV === 'development' && error instanceof Error ? error.message : undefined
);

const hashRefreshToken = (token: string) => (
  crypto.createHash('sha256').update(token).digest('hex')
);

const ALLOWED_PROFILE_FIELDS = ['firstName', 'lastName', 'preferredName', 'age', 'bio', 'avatar'];
const ALLOWED_PREFERENCE_FIELDS = ['crisisAlerts', 'emailNotifications', 'anonymousMode'];

function pickFields(value: unknown, fields: string[]) {
  if (!value || typeof value !== 'object') return {};
  const input = value as Record<string, unknown>;
  return Object.fromEntries(fields.filter(field => Object.hasOwn(input, field)).map(field => [field, input[field]]));
}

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
    generateAccessToken(account: Pick<Account, '_id' | 'email' | 'role' | 'tokenVersion'>): string;
    generateRefreshToken(account: Pick<Account, '_id' | 'email' | 'role' | 'tokenVersion'>): string;
    verifyRefreshToken(token: string): { id: string; type: string; tokenVersion?: number };
    accessTokenLifetime(token: string): number;
  };
  rateLimitStore?: RateLimitStoreFactory;
  loginFailureLimit?: number;
}

export function createIdentityRouter({ accounts, auth, validation, jwt, rateLimitStore, loginFailureLimit = 30 }: IdentityDependencies) {
  const router = express.Router();
  const serviceNamespace = process.env.BACKEND_SERVICE || 'identity';
  const loginLimit = authLimit(rateLimitStore, `${serviceNamespace}:login:ip`, 15 * 60_000, loginFailureLimit, {
    skipSuccessfulRequests: true,
    requestWasSuccessful: (_req, res) => res.statusCode !== 401
  });
  const accountLoginLimit = authLimit(rateLimitStore, `${serviceNamespace}:login:account`, 15 * 60_000, 5, {
    keyGenerator: req => crypto.createHash('sha256').update(req.body.email).digest('hex'),
    skipSuccessfulRequests: true,
    requestWasSuccessful: (_req, res) => res.statusCode !== 401
  });
  const registerLimit = authLimit(rateLimitStore, `${serviceNamespace}:register`, 60 * 60_000, 10);
  const anonymousLimit = authLimit(rateLimitStore, `${serviceNamespace}:anonymous`, 60 * 60_000, 20);
  const refreshLimit = authLimit(rateLimitStore, `${serviceNamespace}:refresh`, 15 * 60_000, 60);

  async function registerAccount(input: import('./accounts').NewAccount) {
    const claims = { _id: accounts.allocateId(), email: input.email, role: input.role, tokenVersion: 0 };
    const token = jwt.generateAccessToken(claims);
    const refreshToken = jwt.generateRefreshToken(claims);
    const user = await accounts.create(claims._id, input, hashRefreshToken(refreshToken));
    return { user, token, refreshToken };
  }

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

        const profile = pickFields(req.body.profile, ['firstName', 'lastName', 'preferredName', 'age']);

        // Create new patient user
        const { user, token, refreshToken } = await registerAccount({
          username,
          email,
          password,
          role: 'patient',
          profile
        });


        res.status(201).json({
          message: 'User registered successfully',
          user,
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
        const { user, token, refreshToken } = await registerAccount({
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


        res.status(201).json({
          success: true,
          message: `${role.charAt(0).toUpperCase() + role.slice(1)} user registered successfully`,
          data: {
            user,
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
        const user = await accounts.authenticate(email, password);
        if (!user) {
          return res.status(401).json({
            error: 'Invalid email or password'
          });
        }

        // Check account status uniformly after password verification
        const isSuspended = Boolean(user.suspendedUntil && Date.parse(user.suspendedUntil) > Date.now());
        if (!user.isActive || isSuspended) {
          return res.status(401).json({
            error: 'Invalid email or password'
          });
        }

        // Generate JWT tokens and persist refresh token hash
        const token = jwt.generateAccessToken(user);
        const refreshToken = jwt.generateRefreshToken(user);

        const publicUser = await accounts.recordLogin(user, hashRefreshToken(refreshToken));
        if (!publicUser) return res.status(401).json({ error: 'Invalid email or password' });

        res.json({
          message: 'Login successful',
          user: publicUser,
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
        const { user: anonymousUser, token, refreshToken } = await registerAccount({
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
        const user = await accounts.publicProfile(String(req.user._id));
        if (!user) return res.status(401).json({ error: 'Account unavailable' });
        res.json({
          valid: true,
          user,
          role: user.role,
          isAnonymous: user.isAnonymous,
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
        await accounts.revokeTokens(String(req.user._id));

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
        const isSuspended = Boolean(user?.suspendedUntil && Date.parse(user.suspendedUntil) > Date.now());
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
        const user = await accounts.publicProfile(String(req.user._id));
        if (!user) return res.status(401).json({ error: 'Account unavailable' });
        res.json({ user });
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

        if (preferences?.anonymousMode === true && req.user.role !== 'patient') {
          return res.status(403).json({ error: 'Only patient accounts can enable anonymous mode' });
        }

        const user = await accounts.updateProfile(
          String(req.user._id),
          pickFields(profile, ALLOWED_PROFILE_FIELDS),
          pickFields(preferences, ALLOWED_PREFERENCE_FIELDS)
        );
        if (!user) return res.status(401).json({ error: 'Account unavailable' });
        res.json({
          message: 'Profile updated successfully',
          user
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
