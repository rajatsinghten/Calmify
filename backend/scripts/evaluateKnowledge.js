require('dotenv').config();
const mongoose = require('mongoose');
const { setTimeout: delay } = require('node:timers/promises');
mongoose.set({ autoCreate: false, autoIndex: false });
const { connectDB, disconnectDB } = require('../infrastructure/mongo');
const { createRagService } = require('../services/ragService');
const { evaluateRetrieval } = require('../data/retrievalEvaluation');

async function main() {
  if (!process.env.MONGODB_URI) throw new Error('Set MONGODB_URI to a database with the approved starter corpus.');
  const useAtlasVector = process.env.RAG_RETRIEVAL_MODE === 'atlas-vector';
  const intervalMs = Number(process.env.RAG_EVALUATION_INTERVAL_MS || (useAtlasVector ? 22_000 : 0));
  if (!Number.isInteger(intervalMs) || intervalMs < 0 || intervalMs > 60_000) throw new RangeError('Invalid evaluation interval.');
  try {
    await connectDB();
    const service = createRagService({ useAtlasVector });
    let first = true;
    const report = await evaluateRetrieval({
      async retrieveContext(options) {
        if (!first && intervalMs) await delay(intervalMs);
        first = false;
        const result = await service.retrieveContext(options);
        if (intervalMs && result.fallbackReason === 'vector-rate-limited') {
          await delay(60_000);
          return service.retrieveContext(options);
        }
        return result;
      }
    });
    console.log(JSON.stringify(report, null, 2));
    if (report.results.some(result => !result.passed) ||
        (useAtlasVector && !report.results.some(result => result.retrievalMode === 'atlas-vector'))) {
      process.exitCode = 1;
    }
  } finally {
    await disconnectDB();
  }
}

main().catch(error => {
  console.error('Knowledge evaluation failed:', error.name);
  process.exitCode = 1;
});
