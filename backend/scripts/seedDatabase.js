require('dotenv').config();
const crypto = require('crypto');
const mongoose = require('mongoose');
const User = require('../models/User');

if (process.env.NODE_ENV === 'production') {
  console.error('❌ Refusing to run seedDatabase.js when NODE_ENV=production.');
  process.exit(1);
}

const generateSeedPassword = () => {
  return `${crypto.randomBytes(12).toString('base64url')}A1a`;
};

const resolvePassword = (envKey) => {
  const configured = process.env[envKey] || process.env.SEED_DEFAULT_PASSWORD;
  if (configured && configured.length >= 8) {
    return { password: configured, generated: false };
  }
  return { password: generateSeedPassword(), generated: true };
};

const seedUsers = [
  {
    username: 'test_patient',
    email: 'patient@calmify.com',
    passwordEnv: 'SEED_PATIENT_PASSWORD',
    role: 'patient',
    profile: {
      firstName: 'Jane',
      lastName: 'Doe',
      age: 24,
      bio: 'Just seeking a safe space to discuss mindfulness and anxiety management.'
    }
  },
  {
    username: 'test_peer',
    email: 'peer@calmify.com',
    passwordEnv: 'SEED_PEER_PASSWORD',
    role: 'peer',
    profile: {
      firstName: 'John',
      lastName: 'Smith',
      age: 28,
      bio: 'Trained volunteer peer supporter. Happy to listen and chat.'
    }
  },
  {
    username: 'test_counselor',
    email: 'counselor@calmify.com',
    passwordEnv: 'SEED_COUNSELOR_PASSWORD',
    role: 'counselor',
    profile: {
      firstName: 'Sarah',
      lastName: 'Jenkins',
      age: 35,
      bio: 'Licensed mental health professional specializing in cognitive behavioral therapy.'
    }
  },
  {
    username: 'test_admin',
    email: 'admin@calmify.com',
    passwordEnv: 'SEED_ADMIN_PASSWORD',
    role: 'admin',
    profile: {
      firstName: 'Alex',
      lastName: 'Admin',
      age: 30,
      bio: 'System administrator for the Calmify platform.'
    }
  }
];

async function seed() {
  try {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('Seeding is prohibited in production environments');
    }

    const mongoUri = process.env.MONGODB_URI;
    if (!mongoUri) {
      throw new Error('MONGODB_URI is not set in backend .env file');
    }

    console.log('Connecting to MongoDB...');
    if (!/^mongodb:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/calmify(?:[-_][\w-]+)?$/.test(mongoUri)) {
      throw new Error('Seed requires a local calmify database URI');
    }
    await mongoose.connect(mongoUri);
    console.log('Connected to MongoDB.');

    await User.init();
    for (const { passwordEnv, ...userFields } of seedUsers) {
      if (await User.exists({ $or: [{ email: userFields.email }, { username: userFields.username }] })) {
        console.log(`Skipping existing account: ${userFields.email}`);
        continue;
      }
      const { password, generated } = resolvePassword(passwordEnv);
      const user = new User({ ...userFields, password });
      await user.save();
      if (generated) {
        console.log(`Created ${userFields.role} user: ${userFields.username} (${userFields.email}) [generated password: ${password}]`);
      } else {
        console.log(`Created ${userFields.role} user: ${userFields.username} (${userFields.email}) [password from ${passwordEnv} / SEED_DEFAULT_PASSWORD]`);
      }
    }

    console.log('Seeding completed successfully!');
  } catch (error) {
    console.error('Seeding failed:', error);
    process.exitCode = 1;
  } finally {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
      console.log('Disconnected from MongoDB.');
    }
  }
}

seed();
