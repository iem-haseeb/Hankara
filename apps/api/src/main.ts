import 'reflect-metadata';
import { createApp } from './app.js';
import { config } from './config.js';

const app = await createApp();
const port = config.PORT ?? config.API_PORT;
await app.listen(port, '0.0.0.0');
console.log(`Hankra API on port ${port}. Files: ${config.S3_BUCKET ? 'S3' : 'database'}. Limits: ${config.REDIS_URL ? 'Redis' : 'memory'}.${config.DEMO_MODE ? ' DEMO MODE IS ON.' : ''}`);
