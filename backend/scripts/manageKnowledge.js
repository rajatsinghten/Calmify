require('dotenv').config();
const { readFile, stat } = require('node:fs/promises');
const { connectDB, disconnectDB } = require('../infrastructure/mongo');
const { submitDraft, publishDraft, revokeVersion } = require('../infrastructure/rag/knowledgeGovernance');

async function main() {
  const [action, ...args] = process.argv.slice(2);
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required.');
  const actor = process.env.KNOWLEDGE_OPERATOR;
  if (!actor) throw new Error('Set KNOWLEDGE_OPERATOR to your operator identifier.');
  const [tenantId, documentId, version, previousVersion] = args;
  try {
    await connectDB();
    let result;
    if (action === 'draft' && args.length === 1) {
      const file = args[0];
      if ((await stat(file)).size > 64_000) throw new Error('Draft file exceeds 64 KB.');
      result = await submitDraft(JSON.parse(await readFile(file, 'utf8')), actor);
    } else if (action === 'publish' && (args.length === 3 || args.length === 4)) {
      result = await publishDraft({ tenantId, documentId, version }, actor, previousVersion);
    } else if (action === 'revoke' && args.length === 3) {
      result = await revokeVersion({ tenantId, documentId, version }, actor);
    } else {
      throw new Error('Use draft <file>, publish <tenant> <document> <version> [previousVersion], or revoke <tenant> <document> <version>.');
    }
    console.log(`${action}: ${result.tenantId}/${result.documentId}@${result.version}`);
  } finally {
    await disconnectDB();
  }
}

main().catch(error => {
  console.error(error.code === 11000 ? 'That version already exists.' : (error.constructor === Error ? error.message : error.name));
  process.exitCode = 1;
});
