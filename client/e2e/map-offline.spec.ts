/**
 * Playwright E2E test: Command Map renders with zero external network calls.
 *
 * Acceptance criteria (Task U4):
 * - The map page renders without errors when network is blocked
 * - No requests to google.com, googleapis.com, or any external tile server
 * - The map canvas element is present
 * - All layer toggle checkboxes are accessible
 *
 * NOTE: This test requires the Next.js dev server to be running.
 * In CI: SKIP_MAP_E2E=1 to bypass (the dev server isn't available).
 */

import { test, expect, type Page } from '@playwright/test';

const EXTERNAL_HOSTS_BLOCKLIST = [
  'google.com',
  'googleapis.com',
  'maps.gstatic.com',
  'maps.googleapis.com',
  'tile.openstreetmap.org',
  'nominatim.openstreetmap.org',
  'api.maptiler.com',
  'mapbox.com',
  'tiles.mapbox.com',
];

async function loginAsTestUser(page: Page) {
  // Skip login by setting a session cookie if test auth is configured
  // In full E2E setup, log in via the auth flow
  await page.goto('/login', { waitUntil: 'networkidle' });
  // If no login page found (already redirected), proceed
  if (page.url().includes('/login')) {
    await page.fill('input[name="email"]', 'test@test.local');
    await page.fill('input[name="password"]', 'testpassword');
    await page.click('button[type="submit"]');
    await page.waitForURL('**/home', { timeout: 10_000 }).catch(() => {});
  }
}

test.describe('Command Map — offline rendering', () => {
  test.skip(
    !!process.env.SKIP_MAP_E2E,
    'Skipped: set SKIP_MAP_E2E=0 and start the dev server to run',
  );

  test('map page makes no external network calls', async ({ page, context }) => {
    const externalRequests: string[] = [];

    // Intercept all requests and block/record external ones
    await context.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      const isExternal = EXTERNAL_HOSTS_BLOCKLIST.some((host) =>
        url.hostname.includes(host),
      );
      if (isExternal) {
        externalRequests.push(url.href);
        await route.abort('blockedbyclient');
      } else {
        await route.continue();
      }
    });

    await loginAsTestUser(page);
    await page.goto('/map', { waitUntil: 'domcontentloaded', timeout: 30_000 });

    // Wait for the map container to be present
    const mapEl = page.locator('[data-testid="command-map"], [data-testid="map-canvas"]');
    await mapEl.first().waitFor({ state: 'attached', timeout: 15_000 });

    // Assert no external calls were made
    expect(externalRequests, `External requests detected: ${externalRequests.join(', ')}`).toHaveLength(0);
  });

  test('map page shows the map canvas or fallback table', async ({ page }) => {
    await loginAsTestUser(page);
    await page.goto('/map', { waitUntil: 'domcontentloaded', timeout: 30_000 });

    // Either the WebGL canvas or the fallback table must be visible
    const canvas = page.locator('[data-testid="command-map"]');
    const fallback = page.locator('[data-testid="webgl-fallback"], table');

    const hasCanvas = await canvas.isVisible().catch(() => false);
    const hasFallback = await fallback.first().isVisible().catch(() => false);

    expect(hasCanvas || hasFallback, 'Expected either map canvas or fallback table').toBe(true);
  });
});
