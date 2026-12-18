require('dotenv').config();
const { connectDB, disconnectDB } = require('../infrastructure/mongo');
const { seedStarterCorpus } = require('../infrastructure/rag/knowledgeStore');
const KnowledgeDocument = require('../models/KnowledgeDocument');

async function main() {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  try {
    await connectDB();
    await KnowledgeDocument.init();
    const records = await seedStarterCorpus();
    console.log(`Starter corpus checked: ${records.length} documents`);
  } finally {
    await disconnectDB();
  }
}

main().catch(error => {
  console.error('Knowledge seed failed:', error.name);
  process.exitCode = 1;
});
