import { logger } from '../../utils/logger.js';
import neo4jDriver from '../neo4j.client.js';

const constraints = [
  'DROP CONSTRAINT phone_number_unique IF EXISTS',
  'DROP CONSTRAINT vehicle_platenumber_unique IF EXISTS',
  'DROP CONSTRAINT bankaccount_accountnumber_unique IF EXISTS',
  'CREATE CONSTRAINT person_id_unique IF NOT EXISTS FOR (p:Person) REQUIRE p.id IS UNIQUE',
  'CREATE CONSTRAINT phone_id_unique IF NOT EXISTS FOR (p:Phone) REQUIRE p.id IS UNIQUE',
  'CREATE CONSTRAINT vehicle_id_unique IF NOT EXISTS FOR (v:Vehicle) REQUIRE v.id IS UNIQUE',
  'CREATE CONSTRAINT bankaccount_id_unique IF NOT EXISTS FOR (b:BankAccount) REQUIRE b.id IS UNIQUE',
  'CREATE CONSTRAINT location_id_unique IF NOT EXISTS FOR (l:Location) REQUIRE l.id IS UNIQUE',
  'CREATE CONSTRAINT case_id_unique IF NOT EXISTS FOR (c:Case) REQUIRE c.id IS UNIQUE',
  'CREATE CONSTRAINT evidence_id_unique IF NOT EXISTS FOR (e:Evidence) REQUIRE e.id IS UNIQUE',

  // Indexes on relationship id and caseId per type
  'CREATE INDEX rel_called_id IF NOT EXISTS FOR ()-[r:CALLED]-() ON (r.id)',
  'CREATE INDEX rel_called_caseid IF NOT EXISTS FOR ()-[r:CALLED]-() ON (r.caseId)',
  
  'CREATE INDEX rel_transacts_id IF NOT EXISTS FOR ()-[r:TRANSACTS]-() ON (r.id)',
  'CREATE INDEX rel_transacts_caseid IF NOT EXISTS FOR ()-[r:TRANSACTS]-() ON (r.caseId)',
  
  'CREATE INDEX rel_cooccurredwith_id IF NOT EXISTS FOR ()-[r:CO_OCCURRED_WITH]-() ON (r.id)',
  'CREATE INDEX rel_cooccurredwith_caseid IF NOT EXISTS FOR ()-[r:CO_OCCURRED_WITH]-() ON (r.caseId)',
  
  'CREATE INDEX rel_associatedwith_id IF NOT EXISTS FOR ()-[r:ASSOCIATED_WITH]-() ON (r.id)',
  'CREATE INDEX rel_associatedwith_caseid IF NOT EXISTS FOR ()-[r:ASSOCIATED_WITH]-() ON (r.caseId)',
  
  'CREATE INDEX rel_owns_id IF NOT EXISTS FOR ()-[r:OWNS]-() ON (r.id)',
  'CREATE INDEX rel_owns_caseid IF NOT EXISTS FOR ()-[r:OWNS]-() ON (r.caseId)',
  
  'CREATE INDEX rel_involvedin_id IF NOT EXISTS FOR ()-[r:INVOLVED_IN]-() ON (r.id)',
  'CREATE INDEX rel_involvedin_caseid IF NOT EXISTS FOR ()-[r:INVOLVED_IN]-() ON (r.caseId)',

  'CREATE INDEX rel_mentionedin_id IF NOT EXISTS FOR ()-[r:MENTIONED_IN]-() ON (r.id)',
  'CREATE INDEX rel_mentionedin_caseid IF NOT EXISTS FOR ()-[r:MENTIONED_IN]-() ON (r.caseId)',
  
  'CREATE INDEX rel_physicalproximity_id IF NOT EXISTS FOR ()-[r:PHYSICAL_PROXIMITY]-() ON (r.id)',
  'CREATE INDEX rel_physicalproximity_caseid IF NOT EXISTS FOR ()-[r:PHYSICAL_PROXIMITY]-() ON (r.caseId)',
];

async function applyConstraints() {
  logger.info('Applying Neo4j constraints...');
  const session = neo4jDriver.session();
  try {
    for (const query of constraints) {
      await session.run(query);
      logger.info(`Executed: ${query}`);
    }
    logger.info('Successfully applied all Neo4j constraints.');
  } catch (error) {
    logger.error(error, 'Error applying Neo4j constraints:');
    process.exit(1);
  } finally {
    await session.close();
    await neo4jDriver.close();
  }
}

// Only run automatically if executed directly via `bun run ...`
if (import.meta.url === import.meta.resolve('./apply-constraints.ts')) {
  applyConstraints();
}
