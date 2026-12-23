import { env } from '../env.js';
import { logger } from '../utils/logger.js';
import { hostOf, isInBoundary } from '../config/boundary.js';
import { featureState } from '../config/features.js';
import { isStarted } from '../config/optional-parts.js';

export function runStartupSelfCheck() {
  logger.info('===================================================');
  logger.info('          CRIMENET STARTUP SELF-CHECK');
  logger.info('===================================================');
  
  logger.info(`Egress Mode: ${env.EGRESS_MODE.toUpperCase()}`);
  if (env.EGRESS_ALLOWLIST) {
    logger.info(`Egress Allowlist: ${env.EGRESS_ALLOWLIST}`);
  }
  logger.info(`Max External Classification: ${env.EXTERNAL_PROVIDER_ALLOWED_CLASSIFICATIONS}`);
  logger.info('---------------------------------------------------');

  /** The host only: a database address holds a password. */
  const printDependency = (name: string, address: string) => {
    const host = hostOf(address) || address;
    const boundaryStr = isInBoundary(host, env.IN_BOUNDARY_HOSTS) ? '✅ IN-BOUNDARY' : '⚠️ LEAVES BOUNDARY';
    logger.info(`- ${name.padEnd(16)} | ${boundaryStr.padEnd(17)} | ${host}`);
  };

  const llm = env.LLM_BASE_URL || 'https://api.openai.com';
  if (featureState(env, 'llm').configured) printDependency('LLM', llm);
  if (featureState(env, 'embeddings').configured) printDependency('Embeddings', env.EMBEDDING_BASE_URL || llm);
  if (env.CLAUDE_FEATURES && env.ANTHROPIC_API_KEY) printDependency('Second reader', 'https://api.anthropic.com');
  printDependency('Vector Store', env.VECTOR_STORE === 'pinecone' ? 'https://api.pinecone.io' : env.DATABASE_URL);
  if (featureState(env, 'reranker').configured) {
    printDependency('Reranker', env.RERANKER_PROVIDER === 'http' ? env.RERANKER_BASE_URL! : 'https://api.pinecone.io');
  }
  printDependency('Database', env.DATABASE_URL);
  printDependency('Graph', env.NEO4J_URI);
  printDependency('Evidence Store', env.S3_ENDPOINT);
  printDependency('Job Queue', env.INNGEST_BASE_URL);
  if (env.CLAMAV_HOST) printDependency('Virus Scanner', env.CLAMAV_HOST);
  if (isStarted(env, 'faces')) printDependency('Face Matching', env.FACE_RECOGNITION_SERVICE_URL);
  printDependency('Doc Analysis', env.DOCUMENT_ANALYSIS_SERVICE_URL);
  if (isStarted(env, 'names')) printDependency('NER', env.NER_SERVICE_URL);
  printDependency('Ledger', env.LEDGER_SERVICE_URL);

  logger.info('===================================================');
  
  import('../offence/offence-loader.js').then(m => m.loadOffences().catch(e => logger.error('Failed to load offences:', e)));
}
