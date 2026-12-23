import { logger } from '../utils/logger.js';
import { OpenApiGeneratorV3 } from '@asteasolutions/zod-to-openapi';
import { registry } from './registry.js';
import * as fs from 'fs';
import * as path from 'path';

function generateOpenAPISpec() {
  const generator = new OpenApiGeneratorV3(registry.definitions);

  const document = generator.generateDocument({
    openapi: '3.0.0',
    info: {
      version: '1.0.0',
      title: 'CrimeNet API',
      description: 'Internal API for CrimeNet platform',
    },
    servers: [{ url: 'http://localhost:4000' }],
  });

  const filePath = path.join(process.cwd(), 'openapi.json');
  fs.writeFileSync(filePath, JSON.stringify(document, null, 2), 'utf-8');
  logger.info(`Generated OpenAPI spec at ${filePath}`);
}

generateOpenAPISpec();
