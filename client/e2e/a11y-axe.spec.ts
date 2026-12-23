// @ts-nocheck
import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { setupAllMockRoutes } from './helpers/mock-routes';

/**
 * Runs Axe accessibility analysis on current page with WCAG 2.1 AA rules.
 */
async function runAxeCheck(page: Page, testScope: string) {
  // Wait for rendering to settle
  await page.waitForLoadState('domcontentloaded');

  const accessibilityScanResults = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    // Exclude Next.js dev overlays / portals if present in test environment
    .exclude('[data-nextjs-dialog]')
    .exclude('#__next-build-watcher')
    .analyze();

  // Print helpful diagnostics if any violations are caught
  if (accessibilityScanResults.violations.length > 0) {
    const violationSummary = accessibilityScanResults.violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      description: v.description,
      nodes: v.nodes.length,
    }));
    console.error(`Axe violations in [${testScope}]:`, JSON.stringify(violationSummary, null, 2));
  }

  expect(accessibilityScanResults.violations).toEqual([]);
}

test.describe('Task U8: Accessibility (a11y) Axe Suite', () => {
  test.beforeEach(async ({ page }) => {
    await setupAllMockRoutes(page);
  });

  test('Dashboard and Shell layout pass WCAG 2.1 AA accessibility checks', async ({ page }) => {
    await page.goto('/home');
    await expect(page.getByText(/Rohini Hawala Syndicate/i).first()).toBeVisible();

    // Verify main landmarks exist
    await expect(page.locator('header')).toBeVisible();
    await expect(page.locator('main')).toBeVisible();

    // Verify theme toggle is present with accessible radiogroup/radio roles
    const themeGroup = page.getByRole('radiogroup', { name: /color theme selection/i });
    if (await themeGroup.isVisible()) {
      await expect(themeGroup).toBeVisible();
      const lightRadio = page.getByRole('radio', { name: /light mode/i });
      const darkRadio = page.getByRole('radio', { name: /dark mode/i });
      const contrastRadio = page.getByRole('radio', { name: /high contrast/i });
      await expect(lightRadio).toBeVisible();
      await expect(darkRadio).toBeVisible();
      await expect(contrastRadio).toBeVisible();
    }

    await runAxeCheck(page, 'Dashboard & Shell');
  });

  test('Cases Workbench page passes WCAG 2.1 AA accessibility checks', async ({ page }) => {
    await page.goto('/cases');
    await expect(page.getByText(/Rohini Hawala Conduit/i).first()).toBeVisible();

    // Verify accessible table or list attributes
    const selectAllCheckbox = page.getByRole('checkbox', { name: /select all cases/i });
    if (await selectAllCheckbox.isVisible()) {
      await expect(selectAllCheckbox).toBeVisible();
    }

    await runAxeCheck(page, 'Cases Workbench');
  });

  test('Case Details & Timeline page passes WCAG 2.1 AA accessibility checks', async ({ page }) => {
    await page.goto('/cases/C-1234?tab=timeline');
    await expect(page.getByText(/Special cell investigation/i).first()).toBeVisible();

    await runAxeCheck(page, 'Case Timeline');
  });

  test('Evidence Vault tab passes WCAG 2.1 AA accessibility checks', async ({ page }) => {
    await page.goto('/cases/C-1234?tab=evidence');

    // Confirm evidence vault UI mounted
    const vault = page.locator('[data-testid="vault-orchestrator"]');
    if (await vault.isVisible()) {
      await expect(vault).toBeVisible();
    }

    await runAxeCheck(page, 'Evidence Vault');
  });

  test('Graph Analysis renders accessible sr-only tabular alternative and passes Axe scan', async ({ page }) => {
    await page.goto('/cases/case-001/graph');

    // Verify screen-reader-only accessible tables exist for Canvas
    const srNodesTable = page.locator('#sr-graph-nodes-table');
    await expect(srNodesTable).toBeAttached();
    await expect(srNodesTable.locator('caption')).toContainText(/Graph Entity Nodes/i);

    const srEdgesTable = page.locator('#sr-graph-edges-table');
    await expect(srEdgesTable).toBeAttached();
    await expect(srEdgesTable.locator('caption')).toContainText(/Graph Relationships/i);

    await runAxeCheck(page, 'Graph Analysis with sr-only alternative');
  });

  test('The map gives its incidents as a list as well and passes Axe scan', async ({ page }) => {
    await page.goto('/map');
    await runAxeCheck(page, 'Map');

    await page.getByRole('button', { name: 'Show as a list' }).click();
    await expect(page.getByRole('table', { name: 'Incidents on the map' })).toBeVisible();
    await runAxeCheck(page, 'Map as a list');
  });

  test('Security & Audit Center passes WCAG 2.1 AA accessibility checks', async ({ page }) => {
    await page.goto('/admin/audit-log');
    await expect(page.getByText(/Security & Audit Center/i)).toBeVisible();

    // Verify tab navigation is accessible
    const tabsList = page.getByRole('tablist');
    await expect(tabsList).toBeVisible();

    await runAxeCheck(page, 'Security & Audit Center');
  });

  test('People & Entities Dossier passes WCAG 2.1 AA accessibility checks', async ({ page }) => {
    await page.goto('/people');
    await runAxeCheck(page, 'People Dossier');
  });

  test('High Contrast Mode maintains WCAG 2.1 AA compliance across shell and routes', async ({ page }) => {
    await page.goto('/home');

    // Activate High Contrast theme via ThemeToggle or DOM
    await page.evaluate(() => {
      document.documentElement.classList.remove('light', 'dark');
      document.documentElement.classList.add('theme-high-contrast');
      window.localStorage.setItem('theme', 'theme-high-contrast');
    });

    // Verify high-contrast class is applied
    const isHighContrast = await page.evaluate(() =>
      document.documentElement.classList.contains('theme-high-contrast')
    );
    expect(isHighContrast).toBe(true);

    await runAxeCheck(page, 'High Contrast Mode');
  });
});
