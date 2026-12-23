/** All settings of the demo's server, built from what scripts/demo-review.sh started. */
import { BUCKET, FIXTURE, type Settings } from './target.js';

export function demoSettings(given: Settings, nameReaderUrl: string): Settings {
  const address = `http://localhost:${given.DEMO_PORT}`;
  /** Where the web app may run beside a demo that was started with --hold. */
  const screen = `http://localhost:${Number(given.DEMO_PORT) + 1}`;
  const secret = given.FIXTURE_PASSWORD;
  /** Not started for the demo. A closed port of this computer, because the defaults could reach a real stack. */
  const nobody = '127.0.0.1:9';
  // An address of its own, so that a scanner on the usual one is neither used nor in the way. Its port cannot be chosen.
  const scanner = given.DEMO_SCANNER_HOST || (process.platform === 'darwin' ? '127.0.0.1' : '127.0.0.2');
  return {
    ...given,
    CRIMENET_SKIP_DOTENV: 'true', NODE_ENV: 'development', PORT: given.DEMO_PORT, BETTER_AUTH_URL: address, CLIENT_URL: screen, CORS_ORIGINS: screen,
    BETTER_AUTH_COOKIE_PREFIX: 'crimenet-demo', BETTER_AUTH_SECRET: secret, INTERNAL_SERVICE_KEY: secret, GATEWAY_SECRET_TOKEN: secret, WATERMARK_HMAC_SECRET: secret,
    AUTH_DEV_LOGIN: 'true', REQUIRE_MFA: 'false', ALLOW_UNSCANNED_FILES: 'false', INNGEST_DEV: 'true', EGRESS_MODE: 'airgapped',
    S3_BUCKET: BUCKET, S3_ACCESS_KEY_ID: FIXTURE, S3_SECRET_ACCESS_KEY: secret, S3_REGION: 'us-east-1',
    CLAMAV_HOST: scanner, CLAMAV_IS_STAND_IN: 'true', IN_BOUNDARY_HOSTS: scanner,
    EMBEDDING_MODEL: 'none', NER_SERVICE_URL: nameReaderUrl,
    FACE_RECOGNITION_SERVICE_URL: `http://${nobody}`, LEDGER_SERVICE_URL: `http://${nobody}`, NEO4J_URI: `bolt://${nobody}`,
  };
}
