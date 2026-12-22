const crypto = require('crypto');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const userSchema = new mongoose.Schema({
  username: {
    type: String,
    required: true,
    unique: true,
    trim: true,
    minlength: 3,
    maxlength: 30
  },
  email: {
    type: String,
    required: true,
    unique: true,
    trim: true,
    lowercase: true
  },
  password: {
    type: String,
    required: true,
    minlength: 6
  },
  role: {
    type: String,
    enum: ['patient', 'peer', 'counselor', 'admin'],
    default: 'patient'
  },
  anonymousId: {
    type: String,
    unique: true,
    sparse: true, // Only for patients who want anonymity
    default: function() {
      if (this.role === 'patient') {
        return `anon_${Date.now().toString(36)}_${crypto.randomBytes(8).toString('hex')}`;
      }
      return undefined;
    }
  },
  isActive: {
    type: Boolean,
    default: true
  },
  lastActive: {
    type: Date,
    default: Date.now
  },
  lastSeen: {
    type: Date
  },
  suspendedUntil: {
    type: Date
  },
  tokenVersion: {
    type: Number,
    default: 0
  },
  refreshTokenHash: {
    type: String,
    default: null
  },
  profile: {
    firstName: {
      type: String,
      trim: true
    },
    lastName: {
      type: String,
      trim: true
    },
    preferredName: {
      type: String,
      trim: true
    },
    age: {
      type: Number,
      min: 13,
      max: 120
    },
    bio: {
      type: String,
      maxlength: 500
    },
    avatar: {
      type: String
    }
  },
  preferences: {
    crisisAlerts: {
      type: Boolean,
      default: true
    },
    emailNotifications: {
      type: Boolean,
      default: true
    },
    anonymousMode: {
      type: Boolean,
      default: false
    }
  },
  isOnline: {
    type: Boolean,
    default: false
  }
}, {
  timestamps: true // This adds createdAt and updatedAt
});

// Index for efficient queries
userSchema.index({ email: 1 });
userSchema.index({ username: 1 });
userSchema.index({ role: 1 });

// Hash password before saving
userSchema.pre('save', async function(next) {
  if (!this.isModified('password')) return next();

  try {
    const salt = await bcrypt.genSalt(12);
    this.password = await bcrypt.hash(this.password, salt);
    next();
  } catch (error) {
    next(error);
  }
});

// Method to compare password
userSchema.methods.comparePassword = async function(candidatePassword) {
  try {
    return await bcrypt.compare(candidatePassword, this.password);
  } catch (error) {
    throw error;
  }
};

// Method to generate JWT access token
userSchema.methods.generateToken = function() {
  if (!process.env.JWT_SECRET) {
    throw new Error('JWT_SECRET environment variable is required');
  }

  return jwt.sign(
    {
      id: this._id,
      email: this.email,
      role: this.role,
      type: 'access',
      tokenVersion: this.tokenVersion ?? 0
    },
    process.env.JWT_SECRET,
    {
      expiresIn: process.env.JWT_ACCESS_EXPIRES_IN || '1h'
    }
  );
};

// Method to update last active timestamp
userSchema.methods.updateLastActive = function() {
  this.lastActive = new Date();
  return this.save();
};

// Remove sensitive fields from JSON output
userSchema.methods.toJSON = function() {
  const userObject = this.toObject();
  userObject.isAnonymous = Boolean(this.anonymousId && this.email === `${this.anonymousId}@anonymous.temp`);
  delete userObject.password;
  delete userObject.refreshTokenHash;
  return userObject;
};

module.exports = mongoose.model('User', userSchema);
