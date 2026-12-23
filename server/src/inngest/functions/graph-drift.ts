import { inngest } from '../client.js';
import prisma from '../../lib/db.js';
import neo4jDriver from '../../graph/neo4j.client.js';
import neo4j from 'neo4j-driver';
import { graphStateOf } from '../../graph/source-links.js';
import { acceptedSourceLinks } from '../../provenance/accepted-links.js';
import { logger } from '../../utils/logger.js';

export const graphDriftMonitor = inngest.createFunction(
    { 
        id: 'graph-drift-monitor',
        triggers: [{ cron: '0 0 * * *' }] // Daily
    },
    async ({ step }) => {
        const cases = await step.run('fetch-active-cases', async () => {
            return await prisma.case.findMany({
                where: { status: { in: ['OPEN', 'UNDER_INVESTIGATION'] } },
                select: { id: true }
            });
        });

        for (const { id: caseId } of cases) {
            await step.run(`check-drift-${caseId}`, async () => {
                // A person with two roles in a case is one node in the graph.
                const pgCounts = {
                    person: (await prisma.personCase.findMany({ where: { caseId }, distinct: ['personId'], select: { personId: true } })).length,
                    call: await prisma.callRecord.count({ where: { caseId } })
                };

                const session = neo4jDriver.session({ defaultAccessMode: neo4j.session.READ });
                let neo4jCounts;
                try {
                    // Each count in its own subquery, so a case without calls still returns a row.
                    const res = await session.run(`
                        CALL { MATCH (p:Person)-[:INVOLVED_IN]->(:Case {id: $caseId}) RETURN count(DISTINCT p) AS personCount }
                        CALL { MATCH ()-[r:CALLED {caseId: $caseId}]->() RETURN count(r) AS callCount }
                        RETURN personCount, callCount
                    `, { caseId });
                    const counts = res.records[0];
                    neo4jCounts = {
                        person: counts?.get('personCount').toNumber() ?? 0,
                        call: counts?.get('callCount').toNumber() ?? 0
                    };
                } finally {
                    await session.close();
                }

                const fileLinks = await graphStateOf(caseId, await acceptedSourceLinks(caseId));
                if (pgCounts.person !== neo4jCounts.person || 
                    pgCounts.call !== neo4jCounts.call ||
                    fileLinks === 'NOT_UP_TO_DATE') {
                    logger.error({ caseId, pgCounts, neo4jCounts, fileLinks }, 'Graph drift detected');
                    
                    // Trigger rebuild
                    await prisma.outboxEvent.create({
                        data: {
                            topic: 'graph.project',
                            payload: { caseId }
                        }
                    });
                }
            });
        }
        
        return { checked: cases.length };
    }
);
