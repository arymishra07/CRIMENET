/** Part 1: the stack as it was before, one key for the store and one account for the database. */
import { CreateBucketCommand, S3Client } from '@aws-sdk/client-s3';
import { directAccessNote } from '../../src/direct-access/accounts.js';
import { checkStoredFile } from '../../src/direct-access/stored-check.js';
import { collect, desk, env, expectReport, finish, keyOf, ownerUrl, people, recorder, say, upload } from './stage.js';

const [account, secret] = [env.S3_ACCESS_KEY_ID!, env.S3_SECRET_ACCESS_KEY!];
await new S3Client({ endpoint: env.S3_ENDPOINT!, region: 'us-east-1', forcePathStyle: true, credentials: { accessKeyId: account, secretAccessKey: secret } }).send(new CreateBucketCommand({ Bucket: env.S3_BUCKET! }));
await people();
const collector = await recorder(ownerUrl);
await upload('old-1');
await upload('old-2');
for (const id of ['old-1', 'old-2']) await checkStoredFile(id);
say('ordinary work raises nothing', (await collect(collector)) === 0);

const address = (await desk('address')).answer!;
await desk('put', { account, secret, key: keyOf('old-1'), text: 'changed' });
await desk('sql', { url: ownerUrl, statements: [`UPDATE "evidence_file" SET "sha512Hash" = repeat('0', 128) WHERE "id" = 'old-2'`] });
await collect(collector);
await collector.beat();
await expectReport('(e) one shared key, file overwritten', 'file:old-1', 'SHARED_ACCOUNT', [account], address);
await expectReport('(e) one shared database account, fingerprint changed', 'file:old-2', 'SHARED_ACCOUNT', ['crimenet'], address);
const note = await directAccessNote();
say('the health view says so', note.startsWith('one shared account'), note);
await collector.stop();
finish();
