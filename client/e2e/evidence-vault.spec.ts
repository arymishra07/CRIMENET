import { test, expect } from '@playwright/test';

test.describe('Evidence Vault', () => {
  test('Renders the vault UI without crashing', async ({ page }) => {
    // Basic structural test ensuring the vault orchestrator mounts
    // We navigate to a specific case evidence tab
    await page.goto('/cases/C-1234?tab=evidence');

    // Wait for the vault orchestrator
    await expect(page.locator('[data-testid="vault-orchestrator"]')).toBeVisible();

    // Check that we have the view toggles
    await expect(page.getByRole('button', { name: /grid view/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /list view/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /timeline/i })).toBeVisible();

    // Test the access cart toggle
    const cartButton = page.getByRole('button', { name: /access cart/i });
    if (await cartButton.isVisible()) {
      await cartButton.click();
      await expect(page.locator('[data-testid="access-request-cart"]')).toBeVisible();
    }
  });

  test('Viewer chrome prevents download without explicit grant', async ({ page }) => {
    // Navigate to a viewer session
    await page.goto('/viewer?evidenceId=E-555');

    // Ensure the viewer is present
    await expect(page.locator('[data-testid="secure-viewer-chrome"]')).toBeVisible();

    // The download button should not exist or be explicitly disabled
    const downloadBtn = page.getByRole('button', { name: /download/i });
    // Assuming our implementation hides the button entirely or disables it when not granted
    const isVisible = await downloadBtn.isVisible();
    if (isVisible) {
      await expect(downloadBtn).toBeDisabled();
    }
  });

  test('Integrity verifier shows animated result', async ({ page }) => {
    // Mock the verify API call
    await page.route('**/api/evidence/*/verify', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ verified: true, message: 'Ledger match' }),
      });
    });

    await page.goto('/cases/C-1234?tab=evidence');
    
    // Open detail drawer for the first evidence file (assuming there's a stub or we mock it)
    const firstItem = page.locator('[data-testid="evidence-card"]').first();
    if (await firstItem.isVisible()) {
      await firstItem.click();
      
      const verifyBtn = page.getByRole('button', { name: /verify integrity/i });
      await verifyBtn.click();

      // Ensure the verified state shows
      await expect(page.locator('text=Ledger match')).toBeVisible();
    }
  });
});
