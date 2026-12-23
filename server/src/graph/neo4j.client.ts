import neo4j from 'neo4j-driver';
import type { Driver, QueryResult, Session, ManagedTransaction } from 'neo4j-driver';
import { env } from '../env.js';

const globalForNeo4j = globalThis as unknown as {
    neo4jDriver: Driver | undefined;
};

function createNeo4jDriver(): Driver {
    const isProd = env.NODE_ENV === 'production';
    const uri = env.NEO4J_URI;
    const isEncrypted = uri.startsWith('neo4j+s://') || uri.startsWith('bolt+s://');
    
    return neo4j.driver(
        uri,
        neo4j.auth.basic(env.NEO4J_USER, env.NEO4J_PASSWORD),
        {
            maxConnectionPoolSize: 100,
            connectionAcquisitionTimeout: 30000,
            encrypted: isProd && isEncrypted ? 'ENCRYPTION_ON' : 'ENCRYPTION_OFF',
        }
    );
}

const neo4jDriver = globalForNeo4j.neo4jDriver ?? createNeo4jDriver();

if (env.NODE_ENV !== "production") {
    globalForNeo4j.neo4jDriver = neo4jDriver;
}

/** Whether the graph database answers within `withinMs`. A driver left alone keeps trying for half a minute. */
export async function graphAnswers(withinMs = 3000): Promise<boolean> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tooLate = new Promise<false>((resolve) => { timer = setTimeout(() => resolve(false), withinMs); });
    try {
        return await Promise.race([neo4jDriver.verifyConnectivity().then(() => true, () => false), tooLate]);
    } finally {
        clearTimeout(timer);
    }
}

export async function runReadOnlyCypher(cypher: string, params: Record<string, any> = {}, timeoutMs: number = 5000): Promise<QueryResult> {
    return await withReadSession(async (session) => {
        return await session.executeRead(async (tx: ManagedTransaction) => {
            return await tx.run(cypher, params);
        }, { timeout: timeoutMs });
    });
}

export async function withReadSession<T>(work: (session: Session) => Promise<T>): Promise<T> {
    const session = neo4jDriver.session({ defaultAccessMode: neo4j.session.READ });
    try {
        return await work(session);
    } finally {
        await session.close();
    }
}

export async function withWriteSession<T>(work: (session: Session) => Promise<T>): Promise<T> {
    const session = neo4jDriver.session({ defaultAccessMode: neo4j.session.WRITE });
    try {
        return await work(session);
    } finally {
        await session.close();
    }
}

export default neo4jDriver;
