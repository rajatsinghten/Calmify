require('dotenv').config();
const { setTimeout: delay } = require('node:timers/promises');
const { connectDB, disconnectDB } = require('../infrastructure/mongo');
const KnowledgeDocument = require('../models/KnowledgeDocument');
const { indexDefinition, searchAtlasDocuments } = require('../infrastructure/rag/atlasVectorSearch');
const { seedStarterCorpus } = require('../infrastructure/rag/knowledgeStore');

async function main() {
  if (!process.env.MONGODB_URI?.startsWith('mongodb+srv://')) {
    throw new Error('Set MONGODB_URI to the target Atlas database before provisioning vector search.');
  }

  try {
    await connectDB();
    await KnowledgeDocument.init();
    await seedStarterCorpus();
    const collection = KnowledgeDocument.collection;
    const database = KnowledgeDocument.db.db;
    const listIndex = async () => (await collection.aggregate([
      { $listSearchIndexes: { name: indexDefinition.name } }
    ]).toArray())[0];

    const existing = await listIndex();
    if (!existing) {
      await database.command({
        createSearchIndexes: collection.name,
        indexes: [indexDefinition]
      });
      console.log(`Created ${indexDefinition.name}`);
    } else if (existing.type !== indexDefinition.type || !indexDefinition.definition.fields.every((expected) =>
      existing.latestDefinition?.fields?.some((field) =>
        Object.entries(expected).every(([key, value]) => field[key] === value)))) {
      throw new Error('The existing knowledge vector index has a different definition.');
    }

    const deadline = Date.now() + 5 * 60_000;
    while (Date.now() < deadline) {
      const index = await listIndex();
      if (index?.status === 'FAILED') throw new Error('Atlas reported that the vector index build failed.');
      if (index?.queryable) {
        let results;
        try {
          results = await searchAtlasDocuments('paced breathing with four equal counts', { approved: true, tenantId: 'global' }, 3);
        } catch (error) {
          if (!/rate limit/i.test(error.message)) throw error;
          await delay(60_000);
          continue;
        }
        if (results.some(({ documentId }) => documentId === 'breathing-box')) {
          console.log(`${indexDefinition.name} is queryable and returned the seeded breathing guide.`);
          return;
        }
      }
      await delay(5_000);
    }
    throw new Error('Timed out waiting for the vector index to return starter results.');
  } finally {
    await disconnectDB();
  }
}

main().catch(error => {
  console.error('Knowledge vector setup failed:', error.codeName || error.name, error.message);
  process.exitCode = 1;
});
