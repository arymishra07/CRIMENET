import prisma from '../lib/db.js';
import neo4jDriver from './neo4j.client.js';
import neo4j from 'neo4j-driver';
import { logger } from '../utils/logger.js';
import { SOURCE_LINK_EDGES, sourceLinkEdges } from './source-links.js';
import { namelessPeople, NODE_WITHOUT_NAME, NODE_WITHOUT_NUMBER, numberlessAssets } from './protected-nodes.js';

const BATCH_SIZE = 5000;

// Relationships recorded for one case. Ownership and association are facts about people and are
// cleared by person instead.
export const CASE_EDGES = `INVOLVED_IN|CALLED|TRANSACTS|TRANSFERRED_TO|CO_OCCURRED_WITH|MENTIONED_IN|${SOURCE_LINK_EDGES}`;

/**
 * Removes what a projection of this case wrote, so that a record deleted or moved to another
 * person in the database does not stay in the graph.
 */
export async function clearCaseEdges(caseId: string) {
    const links = await prisma.personCase.findMany({
        where: { caseId },
        select: { personId: true, person: { select: { mergedFrom: { select: { id: true } } } } },
    });
    // A merged-away record has left the case, but its ties are still in the graph.
    const personIds = links.flatMap(l => [l.personId, ...(l.person?.mergedFrom.map(m => m.id) ?? [])]);
    const session = neo4jDriver.session({ defaultAccessMode: neo4j.session.WRITE });
    try {
        await session.run(`MATCH ()-[r:${CASE_EDGES}]->() WHERE r.caseId = $caseId DELETE r`, { caseId });
        await session.run(
            `MATCH (p:Person)-[r:OWNS|ASSOCIATED_WITH]-() WHERE p.id IN $personIds DELETE r`,
            { personIds },
        );
    } finally {
        await session.close();
    }
}

export async function projectCaseGraph(caseId: string) {
    logger.info(`Starting graph projection for case ${caseId}`);

    await clearCaseEdges(caseId);

    // Nodes
    await projectPersons(caseId);
    await projectPhones(caseId);
    await projectBankAccounts(caseId);
    await projectVehicles(caseId);
    await projectLocations(caseId);
    await projectCases(caseId);
    await projectEvidences(caseId);
    
    // Edges
    await projectInvolvedIn(caseId);
    await projectCalled(caseId);
    await projectTransacts(caseId);
    await projectCoOccurredWith(caseId);
    await projectAssociatedWith(caseId);
    await projectOwns(caseId);
    await projectMentions(caseId);
    for (const { batch, cypher } of await sourceLinkEdges(caseId)) await unwindMerge(batch, cypher);
    
    await prisma.case.update({
        where: { id: caseId },
        data: { graphVersion: { increment: 1 } }
    });

    logger.info(`Finished graph projection for case ${caseId}`);
}

async function projectPersons(caseId: string) {
    const records = await prisma.personCase.findMany({
        where: { caseId },
        include: { person: true }
    });
    const nameless = await namelessPeople(records.map(r => r.person));
    const nodes = records.map(r => ({
        id: r.person.id,
        ...(nameless.has(r.person.id)
            ? { fullName: NODE_WITHOUT_NAME, aliases: [] }
            : { fullName: r.person.fullName ?? '', aliases: r.person.aliases }),
    }));
    await unwindMerge(nodes, `UNWIND $batch AS row MERGE (n:Person {id: row.id}) SET n += row`);
}

async function projectPhones(caseId: string) {
    // Phones involved in calls for this case, or owned by persons in this case
    const callPhones = await prisma.callRecord.findMany({
        where: { caseId },
        select: { callerPhoneId: true, calleePhoneId: true }
    });
    const phoneIds = new Set<string>();
    callPhones.forEach(c => { phoneIds.add(c.callerPhoneId); phoneIds.add(c.calleePhoneId); });
    
    const ownerships = await prisma.ownership.findMany({
        where: { person: { caseLinks: { some: { caseId } } }, phoneId: { not: null } },
        select: { phoneId: true }
    });
    ownerships.forEach(o => o.phoneId && phoneIds.add(o.phoneId));

    if (phoneIds.size === 0) return;

    const phones = await prisma.phone.findMany({
        where: { id: { in: Array.from(phoneIds) } }
    });
    const numberless = await numberlessAssets('phoneId', [...phoneIds]);
    const nodes = phones.map(p => ({ id: p.id, number: numberless.has(p.id) ? NODE_WITHOUT_NUMBER : p.number, carrier: p.carrier ?? '' }));
    await unwindMerge(nodes, `UNWIND $batch AS row MERGE (n:Phone {id: row.id}) SET n += row`);
}

async function projectBankAccounts(caseId: string) {
    const txs = await prisma.transaction.findMany({
        where: { caseId },
        select: { fromAccountId: true, toAccountId: true }
    });
    const accountIds = new Set<string>();
    txs.forEach(t => { if (t.fromAccountId) accountIds.add(t.fromAccountId); if (t.toAccountId) accountIds.add(t.toAccountId); });
    
    const ownerships = await prisma.ownership.findMany({
        where: { person: { caseLinks: { some: { caseId } } }, bankAccountId: { not: null } },
        select: { bankAccountId: true }
    });
    ownerships.forEach(o => o.bankAccountId && accountIds.add(o.bankAccountId));

    if (accountIds.size === 0) return;

    const accounts = await prisma.bankAccount.findMany({
        where: { id: { in: Array.from(accountIds) } }
    });
    const numberless = await numberlessAssets('bankAccountId', [...accountIds]);
    const nodes = accounts.map(a => ({ id: a.id, accountNumber: numberless.has(a.id) ? NODE_WITHOUT_NUMBER : a.accountNumber, bankName: a.bankName, ifsc: a.ifsc }));
    await unwindMerge(nodes, `UNWIND $batch AS row MERGE (n:BankAccount {id: row.id}) SET n += row`);
}

async function projectVehicles(caseId: string) {
    const ownerships = await prisma.ownership.findMany({
        where: { person: { caseLinks: { some: { caseId } } }, vehicleId: { not: null } },
        select: { vehicleId: true }
    });
    const vehicleIds = Array.from(new Set(ownerships.map(o => o.vehicleId).filter(Boolean))) as string[];
    
    if (vehicleIds.length === 0) return;
    
    const vehicles = await prisma.vehicle.findMany({
        where: { id: { in: vehicleIds } }
    });
    const numberless = await numberlessAssets('vehicleId', vehicleIds);
    const nodes = vehicles.map(v => ({ id: v.id, plateNumber: numberless.has(v.id) ? NODE_WITHOUT_NUMBER : v.plateNumber }));
    await unwindMerge(nodes, `UNWIND $batch AS row MERGE (n:Vehicle {id: row.id}) SET n += row`);
}

async function projectLocations(caseId: string) {
    const coocs = await prisma.coOccurrence.findMany({
        where: { caseId, locationId: { not: null } },
        select: { locationId: true }
    });
    const locationIds = Array.from(new Set(coocs.map(c => c.locationId).filter(Boolean))) as string[];
    
    if (locationIds.length === 0) return;
    
    const locs = await prisma.location.findMany({
        where: { id: { in: locationIds } }
    });
    const nodes = locs.map(l => ({ id: l.id, latitude: l.latitude, longitude: l.longitude }));
    await unwindMerge(nodes, `UNWIND $batch AS row MERGE (n:Location {id: row.id}) SET n += row`);
}

async function projectCases(caseId: string) {
    const c = await prisma.case.findUnique({ where: { id: caseId } });
    if (!c) return;
    await unwindMerge([{ id: c.id, firNumber: c.firNumber }], `UNWIND $batch AS row MERGE (n:Case {id: row.id}) SET n += row`);
}

async function projectEvidences(caseId: string) {
    const evs = await prisma.evidenceFile.findMany({ where: { caseId } });
    if (evs.length === 0) return;
    const nodes = evs.map(e => ({ id: e.id, caseId: e.caseId, type: e.sourceType }));
    await unwindMerge(nodes, `UNWIND $batch AS row MERGE (n:Evidence {id: row.id}) SET n += row`);
}

async function projectInvolvedIn(caseId: string) {
    const links = await prisma.personCase.findMany({ where: { caseId } });
    const edges = links.map(l => ({ personId: l.personId, caseId: l.caseId, role: l.role, id: l.id }));
    await unwindMerge(edges, `
        UNWIND $batch AS row 
        MATCH (p:Person {id: row.personId}), (c:Case {id: row.caseId}) 
        MERGE (p)-[r:INVOLVED_IN {id: row.id}]->(c) 
        SET r.caseId = row.caseId, r.role = row.role
    `);
}

async function projectCalled(caseId: string) {
    const calls = await prisma.callRecord.findMany({ where: { caseId } });
    const edges = calls.map(c => ({ 
        id: c.id, caseId, callerId: c.callerPhoneId, calleeId: c.calleePhoneId, 
        occurredAt: c.occurredAt.toISOString(), durationSeconds: c.durationSeconds, 
        confidenceScore: c.confidenceScore, sourceEvidenceId: c.sourceEvidenceId 
    }));
    await unwindMerge(edges, `
        UNWIND $batch AS row 
        MATCH (a:Phone {id: row.callerId}), (b:Phone {id: row.calleeId}) 
        MERGE (a)-[r:CALLED {id: row.id}]->(b) 
        SET r += { caseId: row.caseId, occurredAt: row.occurredAt, durationSeconds: row.durationSeconds, confidenceScore: row.confidenceScore, sourceEvidenceId: row.sourceEvidenceId }
    `);
}

async function projectTransacts(caseId: string) {
    const txs = await prisma.transaction.findMany({ where: { caseId, fromAccountId: { not: null }, toAccountId: { not: null } } });
    const edges = txs.map(t => ({ 
        id: t.id, caseId, fromId: t.fromAccountId, toId: t.toAccountId, 
        amount: Number(t.amount), occurredAt: t.occurredAt.toISOString(), 
        confidenceScore: t.confidenceScore, sourceEvidenceId: t.sourceEvidenceId 
    }));
    await unwindMerge(edges, `
        UNWIND $batch AS row 
        MATCH (a:BankAccount {id: row.fromId}), (b:BankAccount {id: row.toId}) 
        MERGE (a)-[r:TRANSACTS {id: row.id}]->(b) 
        SET r += { caseId: row.caseId, amount: row.amount, occurredAt: row.occurredAt, confidenceScore: row.confidenceScore, sourceEvidenceId: row.sourceEvidenceId }
    `);
}

async function projectCoOccurredWith(caseId: string) {
    const coocs = await prisma.coOccurrence.findMany({ where: { caseId } });
    const edges = coocs.map(c => ({ 
        id: c.id, caseId, aId: c.personAId, bId: c.personBId, 
        occurredAt: c.occurredAt.toISOString(), confidenceScore: c.confidenceScore, 
        sourceEvidenceId: c.sourceEvidenceId 
    }));
    await unwindMerge(edges, `
        UNWIND $batch AS row 
        MATCH (a:Person {id: row.aId}), (b:Person {id: row.bId}) 
        MERGE (a)-[r:CO_OCCURRED_WITH {id: row.id}]->(b) 
        SET r += { caseId: row.caseId, occurredAt: row.occurredAt, confidenceScore: row.confidenceScore, sourceEvidenceId: row.sourceEvidenceId }
    `);
}

async function projectAssociatedWith(caseId: string) {
    const assoc = await prisma.familyOrAssociate.findMany({ 
        // Either end: the clearing above removed the ties of every person of this case.
        where: { OR: [
            { personA: { caseLinks: { some: { caseId } } } },
            { personB: { caseLinks: { some: { caseId } } } },
        ] },
    });
    const edges = assoc.map(a => ({ 
        id: a.id, caseId, aId: a.personAId, bId: a.personBId, 
        type: a.associationType, confidenceScore: a.confidenceScore, 
        sourceEvidenceId: a.sourceEvidenceId 
    }));
    await unwindMerge(edges, `
        UNWIND $batch AS row 
        MATCH (a:Person {id: row.aId}), (b:Person {id: row.bId}) 
        MERGE (a)-[r:ASSOCIATED_WITH {id: row.id}]->(b) 
        SET r += { caseId: row.caseId, type: row.type, confidenceScore: row.confidenceScore, sourceEvidenceId: row.sourceEvidenceId }
    `);
}

async function projectOwns(caseId: string) {
    const owns = await prisma.ownership.findMany({ 
        where: { person: { caseLinks: { some: { caseId } } }, confirmed: true } 
    });
    
    // Group by asset type
    const phoneEdges = owns.filter(o => o.phoneId).map(o => ({ id: o.id, caseId, personId: o.personId, assetId: o.phoneId, confidenceScore: o.confidenceScore, sourceEvidenceId: o.sourceEvidenceId }));
    await unwindMerge(phoneEdges, `
        UNWIND $batch AS row MATCH (p:Person {id: row.personId}), (a:Phone {id: row.assetId}) MERGE (p)-[r:OWNS {id: row.id}]->(a) SET r += { caseId: row.caseId, confidenceScore: row.confidenceScore, sourceEvidenceId: row.sourceEvidenceId }
    `);
    
    const vehicleEdges = owns.filter(o => o.vehicleId).map(o => ({ id: o.id, caseId, personId: o.personId, assetId: o.vehicleId, confidenceScore: o.confidenceScore, sourceEvidenceId: o.sourceEvidenceId }));
    await unwindMerge(vehicleEdges, `
        UNWIND $batch AS row MATCH (p:Person {id: row.personId}), (a:Vehicle {id: row.assetId}) MERGE (p)-[r:OWNS {id: row.id}]->(a) SET r += { caseId: row.caseId, confidenceScore: row.confidenceScore, sourceEvidenceId: row.sourceEvidenceId }
    `);
    
    const bankEdges = owns.filter(o => o.bankAccountId).map(o => ({ id: o.id, caseId, personId: o.personId, assetId: o.bankAccountId, confidenceScore: o.confidenceScore, sourceEvidenceId: o.sourceEvidenceId }));
    await unwindMerge(bankEdges, `
        UNWIND $batch AS row MATCH (p:Person {id: row.personId}), (a:BankAccount {id: row.assetId}) MERGE (p)-[r:OWNS {id: row.id}]->(a) SET r += { caseId: row.caseId, confidenceScore: row.confidenceScore, sourceEvidenceId: row.sourceEvidenceId }
    `);
}

async function unwindMerge(data: any[], cypher: string) {
    if (data.length === 0) return;
    const session = neo4jDriver.session({ defaultAccessMode: neo4j.session.WRITE });
    try {
        for (let i = 0; i < data.length; i += BATCH_SIZE) {
            const batch = data.slice(i, i + BATCH_SIZE);
            await session.run(cypher, { batch });
        }
    } finally {
        await session.close();
    }
}

async function projectMentions(caseId: string) {
    const mentions = await prisma.personEvidenceMention.findMany({ 
        // Only this case's evidence: the person's mentions elsewhere belong to other cases.
        where: { person: { caseLinks: { some: { caseId } } }, evidenceFile: { caseId } } 
    });
    const edges = mentions.map(m => ({ 
        id: m.id, caseId, personId: m.personId, evidenceId: m.evidenceFileId, 
        confidenceScore: m.confidence 
    }));
    await unwindMerge(edges, `
        UNWIND $batch AS row 
        MATCH (p:Person {id: row.personId}), (e:Evidence {id: row.evidenceId}) 
        MERGE (p)-[r:MENTIONED_IN {id: row.id}]->(e) 
        SET r += { caseId: row.caseId, confidenceScore: row.confidenceScore }
    `);
}
