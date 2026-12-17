const mongoose = require('mongoose');
const { mongoUri } = require('../config/runtime');

const connectDB = async () => {
  await mongoose.connect(mongoUri, {
    serverSelectionTimeoutMS: 5000,
    socketTimeoutMS: 45000
  });
};

const connectWithRetry = async (isShuttingDown) => {
  for (let delay = 1000; !isShuttingDown(); delay = Math.min(delay * 2, 15000)) {
    try {
      await connectDB();
      console.log('MongoDB connected');
      return;
    } catch (error) {
      console.error('MongoDB connection failed, retrying:', error.name);
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }
};

const isMongoConnected = () => mongoose.connection.readyState === 1;
const disconnectDB = () => mongoose.disconnect();

module.exports = { connectDB, connectWithRetry, disconnectDB, isMongoConnected };
