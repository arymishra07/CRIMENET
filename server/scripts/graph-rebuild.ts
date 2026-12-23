import { parseArgs } from 'util';
import { projectCaseGraph } from '../src/graph/graph-projector.service.js';
import neo4jDriver from '../src/graph/neo4j.client.js';

async function main() {
    const { values } = parseArgs({
        args: process.argv.slice(2),
        options: {
            case: { type: 'string' }
        }
    });

    if (!values.case) {
        console.error('Usage: bun run graph:rebuild --case <id>');
        process.exit(1);
    }

    try {
        await projectCaseGraph(values.case);
    } catch (e) {
        console.error(e);
        process.exit(1);
    } finally {
        await neo4jDriver.close();
    }
}

main();
