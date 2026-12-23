/**
 * Two cases that share people, and the answers every graph tool and analysis must give from
 * the first one. The caller supplies the runner, so everything can happen inside a
 * transaction that is rolled back.
 */
import * as tools from '../../src/agent/tools/graph-tools.js';
import type { CypherRunner } from '../../src/graph/cypher-runner.js';
import { getCaseCentrality } from '../../src/graph/analytics/centrality.service.js';
import { getCaseCommunities } from '../../src/graph/analytics/community.service.js';
import { predictLinks } from '../../src/graph/analytics/link-prediction.service.js';

const cuid = (name: string) => `cgraphscenario${name}`;
const CASE_A = cuid('casea');
const CASE_B = cuid('caseb');
const [PA1, PA2, PA3, PA4, PB1] = ['pa1', 'pa2', 'pa3', 'pa4', 'pbx'].map(cuid) as [string, string, string, string, string];
const [PH1, PH2, PHB] = ['phone1', 'phone2', 'phoneb'].map(cuid) as [string, string, string];
const [AC1, AC2, AC3, AC4] = ['acct1', 'acct2', 'acct3', 'acct4'].map(cuid) as [string, string, string, string];

const SEED = `
  CREATE (a:Case {id: $caseA}), (b:Case {id: $caseB})
  CREATE (pa1:Person {id: $pa1, fullName: 'Probe One', aliases: []}),
         (pa2:Person {id: $pa2, fullName: 'Probe Two', aliases: ['Chhotu']}),
         (pa3:Person {id: $pa3, fullName: 'Probe Three', aliases: []}),
         (pa4:Person {id: $pa4, fullName: 'Probe Four', aliases: []}),
         (pb1:Person {id: $pb1, fullName: 'Probe Outsider', aliases: []})
  CREATE (pa1)-[:INVOLVED_IN {caseId: $caseA}]->(a), (pa2)-[:INVOLVED_IN {caseId: $caseA}]->(a),
         (pa3)-[:INVOLVED_IN {caseId: $caseA}]->(a), (pa4)-[:INVOLVED_IN {caseId: $caseA}]->(a),
         (pb1)-[:INVOLVED_IN {caseId: $caseB}]->(b)
  CREATE (ph1:Phone {id: $ph1, number: '1'}), (ph2:Phone {id: $ph2, number: '2'}), (phb:Phone {id: $phb, number: '3'})
  CREATE (pa1)-[:OWNS {id: 'own1', sourceEvidenceId: 'file-own1'}]->(ph1), (pa2)-[:OWNS {id: 'own2', caseId: $caseB}]->(ph2),
         (pb1)-[:OWNS {id: 'own3'}]->(phb)
  CREATE (ph1)-[:CALLED {id: 'call-a', caseId: $caseA, sourceEvidenceId: 'file-call', occurredAt: '2026-05-01T00:00:00.000Z'}]->(ph2),
         (ph2)-[:CALLED {id: 'call-b', caseId: $caseB, occurredAt: '2026-05-02T00:00:00.000Z'}]->(phb)
  CREATE (pa2)-[:ASSOCIATED_WITH {id: 'as23', sourceEvidenceId: 'file-23'}]->(pa3), (pa2)-[:ASSOCIATED_WITH {id: 'as24', caseId: $caseB, sourceEvidenceId: 'file-24'}]->(pa4),
         (pa3)-[:ASSOCIATED_WITH {id: 'as3x'}]->(pb1), (pa4)-[:ASSOCIATED_WITH {id: 'as4x', caseId: $caseA}]->(pb1),
         (pa1)-[:CO_OCCURRED_WITH {id: 'co13b', caseId: $caseB, sourceEvidenceId: 'file-other-case'}]->(pa3)
  CREATE (ac1:BankAccount {id: $ac1, accountNumber: '11'}), (ac2:BankAccount {id: $ac2, number: '22'}),
         (ac3:BankAccount {id: $ac3, number: '33'}), (ac4:BankAccount {id: $ac4, number: '44'})
  CREATE (pa1)-[:OWNS {id: 'own4'}]->(ac1)
  CREATE (ac1)-[:TRANSACTS {id: 't12', caseId: $caseA, amount: 100.0}]->(ac2),
         (ac2)-[:TRANSFERRED_TO {id: 't23', caseId: $caseA, amount: 5000.0}]->(ac3),
         (ac3)-[:TRANSFERRED_TO {id: 't34', caseId: $caseB, amount: 9999.0}]->(ac4)
`;

export interface Check {
  name: string;
  actual: unknown;
  expected: unknown;
}

export async function graphScenario(run: CypherRunner): Promise<Check[]> {
  await run(SEED, {
    caseA: CASE_A, caseB: CASE_B, pa1: PA1, pa2: PA2, pa3: PA3, pa4: PA4, pb1: PB1,
    ph1: PH1, ph2: PH2, phb: PHB, ac1: AC1, ac2: AC2, ac3: AC3, ac4: AC4,
  });

  const checks: Check[] = [];
  const check = (name: string, actual: unknown, expected: unknown) => checks.push({ name, actual, expected });
  const pick = (rows: Array<Record<string, unknown>>, key: string) => rows.map((r) => r[key]).sort();
  const flow = async (accountId: string, direction: 'IN' | 'OUT' | 'BOTH', minAmount?: number) =>
    pick(await tools.moneyFlow({ accountId, direction, depth: 3, minAmount }, CASE_A, run), 'accountId');

  check('findPerson', pick(await tools.findPerson({ name: 'probe' }, CASE_A, run), 'personId'), [PA1, PA2, PA3, PA4].sort());
  check('findPerson by alias', pick(await tools.findPerson({ name: 'chhotu' }, CASE_A, run), 'personId'), [PA2]);
  check('getProfile outsider', await tools.getProfile({ personId: PB1 }, CASE_A, run), []);
  const [profile] = await tools.getProfile({ personId: PA1 }, CASE_A, run);
  check('getProfile assets', pick((profile?.assets ?? []) as Array<Record<string, unknown>>, 'assetId'), [AC1, PH1].sort());

  const near = pick(await tools.neighbors({ personId: PA1, depth: 3 }, CASE_A, run), 'neighborId');
  check('neighbors within three hops', near, [PH1, PH2, PA2, AC1, AC2, AC3].sort());
  const dated = pick(await tools.neighbors({ personId: PA1, depth: 2, from: '2026-04-01T00:00:00.000Z' }, CASE_A, run), 'neighborId');
  check('neighbors with a date filter keeps ownership', dated, [AC1, PH1, PH2].sort());

  const [route] = await tools.pathBetween({ personAId: PA1, personBId: PA3, maxHops: 6 }, CASE_A, run);
  check('pathBetween ignores the other case', route?.edgeIds, ['own1', 'call-a', 'own2', 'as23']);
  check('pathBetween outsider', await tools.pathBetween({ personAId: PA1, personBId: PB1, maxHops: 6 }, CASE_A, run), []);

  check('callsBetween', pick(await tools.callsBetween({ phoneAId: PH1, phoneBId: PH2 }, CASE_A, run), 'edgeId'), ['call-a']);
  check('callsBetween other case', await tools.callsBetween({ phoneAId: PH2, phoneBId: PHB }, CASE_A, run), []);
  check('topContacts', pick(await tools.topContacts({ personId: PA2 }, CASE_A, run), 'contactId'), [PA3, PA4].sort());
  check('commonContacts', pick(await tools.commonContacts({ personAId: PA3, personBId: PA4 }, CASE_A, run), 'personId'), [PA2]);

  check('moneyFlow out', await flow(AC1, 'OUT'), [AC2, AC3].sort());
  check('moneyFlow in', await flow(AC1, 'IN'), []);
  check('moneyFlow into third account', await flow(AC3, 'IN'), [AC1, AC2].sort());
  check('moneyFlow minimum amount', await flow(AC2, 'BOTH', 1000), [AC3]);

  check('timeline', pick(await tools.timeline({ entityId: PA1 }, CASE_A, run), 'edgeId'), ['own1', 'own4']);

  const central = await getCaseCentrality(CASE_A, run);
  check('centrality people', central.map((r) => r.personId).sort(), [PA1, PA2, PA3, PA4].sort());
  check('centrality top', central[0]?.personId, PA2);
  check('centrality degree of the hub', central[0]?.degreeScore, 3);
  check('files behind the hub', central[0]?.sourceEvidenceIds, ['file-23', 'file-24', 'file-call', 'file-own1']);
  const eigen = new Map(central.map((r) => [r.personId, r.eigenvectorScore]));
  check('eigenvector is highest at the hub', [PA1, PA3, PA4].every((id) => eigen.get(id)! > 0 && eigen.get(id)! < eigen.get(PA2)!), true);
  const communities = await getCaseCommunities(CASE_A, run);
  check('community people', communities.map((r) => r.personId).sort(), [PA1, PA2, PA3, PA4].sort());
  check('community fit', communities.every((r) => Number.isFinite(r.modularity)), true);

  const links = await predictLinks(CASE_A, 5, run);
  check('link prediction', links.map((l) => [l.node1Id, l.node2Id]), [[PA3, PA4]]);
  check('files behind a possible link', links[0]?.sourceEvidenceIds, ['file-23', 'file-24']);
  check('analysis of an empty case', await getCaseCentrality(cuid('nocase'), run), []);
  return checks;
}
