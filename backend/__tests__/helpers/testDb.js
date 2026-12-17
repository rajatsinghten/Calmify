const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

let mongoServer;

const setupEnv = () => {
  process.env.NODE_ENV = 'test';
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-key-at-least-32-chars';
  process.env.JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || 'test-refresh-secret-key-at-least-32-chars';
  process.env.MESSAGE_ENCRYPTION_KEY = process.env.MESSAGE_ENCRYPTION_KEY || 'test-encryption-key-32-chars-min';
  process.env.AUTH_RATE_LIMIT_MAX = '1000';
  process.env.API_RATE_LIMIT_MAX = '1000';
  process.env.AI_RATE_LIMIT_MAX = '1000';
  delete process.env.GROQ_API_KEY;
};

const connectTestDb = async () => {
  setupEnv();
  mongoServer = await MongoMemoryServer.create({
    binary: { version: '6.0.14' },
    instance: { ip: '127.0.0.1' }
  });
  const uri = mongoServer.getUri();
  await mongoose.connect(uri);
};

const clearTestDb = async () => {
  const collections = mongoose.connection.collections;
  for (const key of Object.keys(collections)) {
    await collections[key].deleteMany({});
  }
};

const closeTestDb = async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.connection.close();
  if (mongoServer) {
    await mongoServer.stop();
  }
};

module.exports = {
  setupEnv,
  connectTestDb,
  clearTestDb,
  closeTestDb
};
