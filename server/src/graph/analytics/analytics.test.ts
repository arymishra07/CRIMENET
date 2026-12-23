import { expect, test, describe, beforeAll, afterAll } from 'bun:test';
import neo4jDriver from '../../graph/neo4j.client.js';
import { getCaseCentrality } from './centrality.service.js';
import { getCaseCommunities } from './community.service.js';
import neo4j from 'neo4j-driver';

describe('Graph Analytics - Cypher Builders & Integration', () => {
    let dockerAvailable = false;
    
    beforeAll(async () => {
        try {
            const session = neo4jDriver.session();
            await session.run('RETURN 1');
            await session.close();
            dockerAvailable = true;
        } catch {
            dockerAvailable = false;
        }
    });

    test('cross-case leak test', async () => {
        if (!dockerAvailable) return;
        
        const session = neo4jDriver.session({ defaultAccessMode: neo4j.session.WRITE });
        try {
            // Setup two cases sharing a phone, but no persons directly
            // Case A: Person1 -> Phone1
            // Case B: Person2 -> Phone1
            
            await session.run(`
                MERGE (p1:Person {id: 'p1'})
                MERGE (p2:Person {id: 'p2'})
                MERGE (ph:Phone {id: 'ph1'})
                
                // Case A
                MERGE (p1)-[:INVOLVED_IN {caseId: 'caseA'}]->(:Case {id: 'caseA'})
                MERGE (p1)-[:OWNS {caseId: 'caseA'}]->(ph)
                MERGE (p1)-[:CO_OCCURRED_WITH {caseId: 'caseA'}]->(p1) // Self-loop for centrality graph projection
                
                // Case B
                MERGE (p2)-[:INVOLVED_IN {caseId: 'caseB'}]->(:Case {id: 'caseB'})
                MERGE (p2)-[:OWNS {caseId: 'caseB'}]->(ph)
                MERGE (p2)-[:CO_OCCURRED_WITH {caseId: 'caseB'}]->(p2)
            `);
            
            const resultsA = await getCaseCentrality('caseA');
            const p2InA = resultsA.find(r => r.personId === 'p2');
            expect(p2InA).toBeUndefined(); // Case A should not leak Person 2
            
            const resultsB = await getCaseCentrality('caseB');
            const p1InB = resultsB.find(r => r.personId === 'p1');
            expect(p1InB).toBeUndefined(); // Case B should not leak Person 1
            
        } finally {
            // Only what this test created: the database may hold a projected case graph.
            await session.run(`
                MATCH (n) WHERE n.id IN ['p1', 'p2', 'ph1', 'caseA', 'caseB'] DETACH DELETE n
            `);
            await session.close();
        }
    });
});
