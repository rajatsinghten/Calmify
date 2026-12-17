#!/usr/bin/env node

/**
 * Calmify Health Check Script
 * Verifies that all components are properly configured and running
 */

const fs = require('fs');
const path = require('path');

async function runHealthCheck() {
  console.log('🏥 Calmify Mental Health Platform - Health Check');
  console.log('===============================================\n');

  const healthStatus = {
    environment: false,
    dependencies: false,
    mongodb: false,
    redis: false,
    secrets: false,
    externalServices: false
  };

  const warnings = [];
  const errors = [];

  const envPath = path.join(__dirname, '.env');
  const packageJsonPath = path.join(__dirname, 'package.json');
  const nodeModulesPath = path.join(__dirname, 'node_modules');

  // Check environment file
  console.log('🔍 Checking environment configuration...');
  if (fs.existsSync(envPath)) {
    console.log('✅ .env file exists');
    healthStatus.environment = true;
    require('dotenv').config({ path: envPath });
  } else {
    console.log('⚠️  .env file not found (checking process environment)');
    warnings.push('Environment file missing - copy .env.example to .env for local runs');
  }

  // Check critical environment variables
  const criticalVars = [
    'MONGODB_URI',
    'JWT_SECRET',
    'JWT_REFRESH_SECRET',
    'SESSION_SECRET'
  ];

  const missingVars = [];
  criticalVars.forEach((varName) => {
    const val = process.env[varName];
    if (!val || val.includes('change-this') || val.includes('your-')) {
      missingVars.push(varName);
    }
  });

  if (missingVars.length === 0) {
    console.log('✅ Critical environment variables are configured');
    healthStatus.secrets = true;
  } else {
    console.log('⚠️  Missing or default values for:', missingVars.join(', '));
    warnings.push('Some environment variables need configuration');
    if (!healthStatus.environment) {
      errors.push('Environment configuration missing - copy .env.example to .env and configure secrets');
    }
  }

  // Check dependencies
  console.log('\n📦 Checking dependencies...');
  try {
    JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
    if (fs.existsSync(nodeModulesPath)) {
      console.log('✅ Dependencies are installed');
      healthStatus.dependencies = true;
    } else {
      console.log('❌ node_modules not found');
      errors.push('Dependencies not installed - run npm install');
    }
  } catch (error) {
    console.log('❌ Cannot read package.json');
    errors.push('Invalid package.json file');
  }

  // Check MongoDB connection
  console.log('\n🗄️  Checking MongoDB connection...');
  if (process.env.MONGODB_URI) {
    let mongoose;
    try {
      mongoose = require('mongoose');
      await mongoose.connect(process.env.MONGODB_URI, {
        serverSelectionTimeoutMS: 5000,
        socketTimeoutMS: 5000
      });
      console.log('✅ MongoDB connection successful');
      healthStatus.mongodb = true;
    } catch (error) {
      console.log('❌ MongoDB connection failed:', error.message);
      if (error.message.includes('ECONNREFUSED')) {
        errors.push('MongoDB server is not running');
      } else if (error.message.includes('authentication failed')) {
        errors.push('MongoDB authentication failed - check credentials');
      } else {
        errors.push('MongoDB connection error - check MONGODB_URI');
      }
    } finally {
      if (mongoose && mongoose.connection && mongoose.connection.readyState !== 0) {
        await mongoose.disconnect().catch(() => {});
      }
    }
  } else {
    console.log('⚠️  MONGODB_URI not configured');
    warnings.push('MongoDB URI needs configuration');
  }

  // Check optional Redis connection
  console.log('\n🔄 Checking Redis connection...');
  if (process.env.REDIS_URL) {
    let redis;
    try {
      redis = require('redis');
    } catch (error) {
      if (error.code === 'MODULE_NOT_FOUND') {
        console.log('⚠️  Optional redis package is not installed - skipping Redis check');
        warnings.push('Optional redis package not installed');
      } else {
        console.log('⚠️  Unable to load optional redis client:', error.message);
        warnings.push('Redis client unavailable');
      }
    }

    if (redis) {
      const client = redis.createClient({ url: process.env.REDIS_URL });
      client.on('error', (error) => {
        console.log('❌ Redis connection failed:', error.message);
      });

      try {
        await client.connect();
        const result = await client.ping();
        if (result === 'PONG') {
          console.log('✅ Redis connection successful');
          healthStatus.redis = true;
        } else {
          warnings.push('Redis ping returned unexpected response');
        }
      } catch (error) {
        console.log('❌ Redis ping failed:', error.message);
        errors.push('Redis is not responding');
      } finally {
        await client.disconnect().catch(() => {});
      }
    }
  } else {
    console.log('ℹ️  REDIS_URL not configured (optional)');
  }

  // Check external services
  console.log('\n🌐 Checking external service configuration...');
  const externalServices = {
    'Groq AI (Chatbot)': 'GROQ_API_KEY',
    'Azure OpenAI API (Optional)': 'AZURE_OPENAI_API_KEY',
    'OpenAI API (Optional)': 'OPENAI_API_KEY',
    'Twilio SMS': 'TWILIO_ACCOUNT_SID',
    'AWS SNS': 'AWS_ACCESS_KEY_ID',
    'SMTP Email': 'EMAIL_USER'
  };

  let configuredServices = 0;
  Object.entries(externalServices).forEach(([service, envVar]) => {
    const val = process.env[envVar];
    if (val && !val.includes('your-') && !val.includes('change-this')) {
      console.log(`✅ ${service} configured`);
      configuredServices++;
    } else {
      console.log(`⚠️  ${service} not configured`);
    }
  });

  if (configuredServices > 0) {
    healthStatus.externalServices = true;
    console.log(`✅ ${configuredServices} external service(s) configured`);
  } else {
    console.log('⚠️  No external services configured (optional for development)');
    warnings.push('External services not configured - AI/notification features will use fallbacks');
  }

  // Display summary
  console.log('\n📊 Health Check Summary');
  console.log('======================');

  const overallHealth = Object.values(healthStatus).filter(Boolean).length;
  const totalChecks = Object.keys(healthStatus).length;

  console.log(`Overall Health: ${overallHealth}/${totalChecks} components healthy`);
  console.log(`Environment: ${healthStatus.environment ? '✅' : '⚠️'}`);
  console.log(`Dependencies: ${healthStatus.dependencies ? '✅' : '❌'}`);
  console.log(`MongoDB: ${healthStatus.mongodb ? '✅' : '❌'}`);
  console.log(`Redis (Optional): ${healthStatus.redis ? '✅' : 'ℹ️'}`);
  console.log(`Secrets: ${healthStatus.secrets ? '✅' : '⚠️'}`);
  console.log(`External Services: ${healthStatus.externalServices ? '✅' : '⚠️'}`);

  if (errors.length > 0) {
    console.log('\n❌ Critical Issues:');
    errors.forEach((error) => console.log(`   • ${error}`));
  }

  if (warnings.length > 0) {
    console.log('\n⚠️  Warnings:');
    warnings.forEach((warning) => console.log(`   • ${warning}`));
  }

  console.log('\n🎯 Recommendations:');
  if (!healthStatus.environment) {
    console.log('   • Copy .env.example to .env and configure your environment variables');
  }
  if (!healthStatus.dependencies) {
    console.log('   • Run "npm install" inside backend/ to install dependencies');
  }
  if (!healthStatus.mongodb) {
    console.log('   • Ensure MongoDB is running or configure MongoDB Atlas');
  }
  if (!healthStatus.secrets) {
    console.log('   • Update environment variables in .env file');
  }
  if (warnings.length === 0 && errors.length === 0) {
    console.log('   • Your setup looks good! Run "npm run dev" to start the server');
  }

  console.log('\n📚 Resources:');
  console.log('   • Setup Guide: README.md');
  console.log('   • API Documentation: API_DOCUMENTATION.md');
  console.log('   • MongoDB Atlas: https://www.mongodb.com/atlas');

  process.exit(errors.length > 0 ? 1 : 0);
}

runHealthCheck().catch((error) => {
  console.error('❌ Unexpected health check failure:', error);
  process.exit(1);
});
