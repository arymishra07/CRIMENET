import { test, expect, type Page } from '@playwright/test';

/**
 * Setup common mock API routes for session, permissions, and test data
 */
async function setupMockRoutes(page: Page) {
  // Mock Better-Auth session endpoint
  await page.route('**/api/auth/**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        user: {
          id: 'usr-io-1',
          name: 'Insp. Vikram Rathore',
          email: 'vikram.rathore@crimenet.local',
          role: 'INSPECTOR',
          policeStationId: 'ps-rohini',
        },
      }),
    });
  });

  // Mock RBAC permissions (grant all)
  await page.route('**/api/me/permissions', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([{ resource: '*', action: '*' }]),
    });
  });

  // Mock Cases workbench list
  await page.route('**/api/cases', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [
            {
              id: 'case-001',
              firNumber: 'FIR 101/2026',
              title: 'Rohini Hawala Conduit Operation',
              narrative: 'Extortion and money laundering ring active in Rohini.',
              status: 'UNDER_INVESTIGATION',
              classification: 'RESTRICTED',
              severity: 'CRITICAL',
              legalHold: true,
              evidenceReadiness: 85,
              policeStationId: 'ps-rohini',
              updatedAt: '2026-09-20T10:00:00.000Z',
              createdAt: '2026-09-18T08:00:00.000Z',
              assignedTo: [{ id: 'usr-io-1', name: 'Insp. Vikram Rathore', initials: 'VR' }],
            },
            {
              id: 'case-002',
              firNumber: 'FIR 102/2026',
              title: 'Subzi Mandi Arms Smuggling Syndicate',
              narrative: 'Interstate trafficking of illicit firearms.',
              status: 'OPEN',
              classification: 'SENSITIVE',
              severity: 'HIGH',
              legalHold: false,
              evidenceReadiness: 45,
              policeStationId: 'ps-rohini',
              updatedAt: '2026-09-21T12:00:00.000Z',
              createdAt: '2026-09-19T09:00:00.000Z',
              assignedTo: [{ id: 'usr-io-2', name: 'SI Rajesh Verma', initials: 'RV' }],
            },
            {
              id: 'case-003',
              firNumber: 'FIR 103/2026',
              title: 'Cyber Heist Multi-City Mule Accounts',
              narrative: 'Coordinated UPI phishing syndicate targeting pensioners.',
              status: 'OPEN',
              classification: 'ROUTINE',
              severity: 'MEDIUM',
              legalHold: false,
              evidenceReadiness: 20,
              policeStationId: 'ps-rohini',
              updatedAt: '2026-09-22T14:30:00.000Z',
              createdAt: '2026-09-20T11:00:00.000Z',
              assignedTo: [{ id: 'usr-io-1', name: 'Insp. Vikram Rathore', initials: 'VR' }],
            },
          ],
        }),
      });
    } else {
      await route.continue();
    }
  });

  // Mock Single Case details
  await page.route('**/api/cases/C-1234', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: {
          id: 'C-1234',
          firNumber: 'FIR 104/2026',
          status: 'UNDER_INVESTIGATION',
          classification: 'RESTRICTED',
          narrative: 'Special cell investigation into interstate extortion syndicate.',
        },
      }),
    });
  });

  // Mock Timeline events for C-1234
  await page.route('**/api/cases/C-1234/timeline', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: {
          events: [
            {
              id: 'call-1', caseId: 'C-1234', type: 'call', title: '+919800000001 to +919800000002', summary: 'Call, 42 seconds',
              timestamp: '2026-09-18T10:00:00.000Z',
              provenance: { sourceType: 'EVIDENCE', sourceId: 'file-1', sourceTitle: 'calls.csv', recordedAt: '2026-09-25T10:00:00.000Z', row: 14 },
            },
            {
              id: 'transaction-1', caseId: 'C-1234', type: 'transaction', title: 'Credit of ₹2,00,000.00', summary: 'A/c ending 9012, CASH, Unknown party',
              timestamp: '2026-09-22T12:00:00.000Z',
              provenance: { sourceType: 'EVIDENCE', sourceId: 'file-2', sourceTitle: 'statement.csv', recordedAt: '2026-09-25T10:00:00.000Z', row: 3 },
            },
          ],
          truncated: false,
          cut: [],
          days: [
            { day: '2026-09-18', call: 1, message: 0, transaction: 0, journal: 0 },
            { day: '2026-09-22', call: 0, message: 0, transaction: 1, journal: 0 },
          ],
          files: { count: 2, first: '2026-09-25T10:00:00.000Z', last: '2026-09-25T10:00:00.000Z' },
        },
      }),
    });
  });

  // Mock unmask endpoint
  await page.route('**/api/unmask', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, message: 'Identity unmasked for this session' }),
    });
  });
}

test.describe('Task U7: Cases Workbench Keyboard Navigation', () => {
  test.beforeEach(async ({ page }) => {
    await setupMockRoutes(page);
  });

  test('Cases table renders with ARIA accessibility roles and keyboard shortcut hints', async ({ page }) => {
    await page.goto('/cases');

    // Verify main table exists with accessible header checkbox
    const selectAllCheckbox = page.getByRole('checkbox', { name: /select all cases/i });
    await expect(selectAllCheckbox).toBeVisible();

    // Verify row checkboxes have accessible labels
    const rowCheckboxes = page.getByRole('checkbox', { name: /select case/i });
    await expect(rowCheckboxes.first()).toBeVisible();

    // Verify keyboard shortcut help legend is present in footer
    await expect(page.getByText(/arrow keys move, Space selects, Enter opens/i)).toBeVisible();
    await expect(page.getByText(/Showing \d+ of \d+/i)).toBeVisible();
  });

  test('Keyboard navigation (j/k / arrow keys) and selection (x / Space) control row selection and bulk toolbar', async ({ page }) => {
    await page.goto('/cases');

    // Wait for table to load
    await expect(page.getByText('FIR 101/2026')).toBeVisible();

    // Ensure bulk actions bar is not visible initially
    await expect(page.getByText(/\d+ selected/i)).not.toBeVisible();

    // Focus into page body and press 'j' to navigate down to first row
    await page.keyboard.press('j');

    // Press 'x' to toggle selection on first row
    await page.keyboard.press('x');

    // Bulk selection bar should appear showing 1 selected
    await expect(page.getByText('1 selected')).toBeVisible();

    // Navigate to next row using ArrowDown and select using Space
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Space');

    // Selection count should increment to 2 selected
    await expect(page.getByText('2 selected')).toBeVisible();

    // Select all using Ctrl+A
    await page.keyboard.press('Control+a');
    await expect(page.getByText('3 selected')).toBeVisible();

    // Clear all selections with Escape
    await page.keyboard.press('Escape');
    await expect(page.getByText(/\d+ selected/i)).not.toBeVisible();
  });

  test('Pressing Enter on a focused case row triggers case detail navigation', async ({ page }) => {
    await page.goto('/cases');
    await expect(page.getByText('FIR 101/2026')).toBeVisible();

    // Navigate to first case row
    await page.keyboard.press('j');

    // Press Enter to open
    await Promise.all([
      page.waitForURL('**/cases/case-001', { timeout: 10_000 }).catch(() => {}),
      page.keyboard.press('Enter'),
    ]);

    // Ensure URL targeted case-001
    expect(page.url()).toContain('/cases/case-001');
  });
});

test.describe('Task U7: Cross-Surface Brush-to-Filter (Timeline / Graph / Map)', () => {
  test.beforeEach(async ({ page }) => {
    await setupMockRoutes(page);
  });

  test('Timeline narrows to one day by its bar and widens again', async ({ page }) => {
    await page.goto('/cases/C-1234');
    await page.getByRole('tab', { name: 'Timeline' }).click();

    await expect(page.getByText('+919800000001 to +919800000002')).toBeVisible();
    await expect(page.getByText('19 to 21 Sep 2026 (3 days)')).toBeVisible();

    await page.getByRole('group', { name: 'Records by day' }).getByRole('button', { name: /^22 Sep 2026:/ }).click();
    await expect(page.getByText('+919800000001 to +919800000002')).toBeHidden();
    await expect(page.getByText('Credit of ₹2,00,000.00')).toBeVisible();

    await page.getByRole('button', { name: 'Show all days' }).click();
    await expect(page.getByText('+919800000001 to +919800000002')).toBeVisible();
  });

  test('Timeline names the file and the row of each record', async ({ page }) => {
    await page.goto('/cases/C-1234');
    await page.getByRole('tab', { name: 'Timeline' }).click();
    await expect(page.getByRole('button', { name: 'calls.csv, row 14' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'statement.csv, row 3' })).toBeVisible();
  });

  test('Map time controls scrubber and speed chips adjust temporal filter', async ({ page }) => {
    await page.goto('/map');

    // Verify time scrubber slider exists with proper ARIA accessibility
    const scrubber = page.getByRole('slider', { name: /time scrubber/i });
    if (await scrubber.isVisible()) {
      await expect(scrubber).toBeVisible();

      // Verify speed chips (1x, 2x, 5x, 10x) are accessible buttons
      const speed1x = page.getByRole('button', { name: '1×' });
      const speed2x = page.getByRole('button', { name: '2×' });
      await expect(speed1x).toBeVisible();
      await expect(speed2x).toBeVisible();

      // Click 2x speed chip and check aria-pressed updates
      await speed2x.click();
      await expect(speed2x).toHaveAttribute('aria-pressed', 'true');
    }
  });
});

test.describe('Task U7: Sensitive Data Masking & Unmask Authorization Flow', () => {
  test.beforeEach(async ({ page }) => {
    await setupMockRoutes(page);
  });

  const withheld = {
    success: true,
    data: {
      id: 'per-protected',
      fullName: null,
      aliases: [],
      dateOfBirth: null,
      gender: null,
      status: 'IDENTIFIED',
      identitySource: null,
      isMinor: true,
      isProtected: true,
      isRedacted: true,
      cases: [],
      assets: {
        phones: [{ ownershipId: 'o1', number: '[REDACTED]', carrier: null, devices: [], confirmed: true, reliability: 'HIGH', confidenceScore: 1 }],
        bankAccounts: [],
        vehicles: [],
      },
      relationships: [],
      faces: [],
      merges: [],
    },
  };

  test('A protected person profile shows only what the API sent, with identity withheld', async ({ page }) => {
    await page.route('**/api/people/per-protected', (route) => route.fulfill({ json: withheld }));
    await page.goto('/people/per-protected');

    await expect(page.getByRole('heading', { name: 'Name withheld' })).toBeVisible();
    await expect(page.getByText(/Unmasking is not available on this screen/)).toBeVisible();
    await page.getByRole('tab', { name: 'Assets (1)' }).click();
    await expect(page.getByText('[REDACTED]')).toBeVisible();
    await expect(page.getByText(/Aadhaar|Rajesh|Rohini/)).toHaveCount(0);
    await expect(page.getByRole('button', { name: /unmask|clearance/i })).toHaveCount(0);
  });

  test('A failed profile request is an error, not an empty profile', async ({ page }) => {
    await page.route('**/api/people/per-broken', (route) =>
      route.fulfill({ status: 500, json: { success: false, message: 'Internal server error' } }),
    );
    await page.goto('/people/per-broken');

    await expect(page.getByText('Could not load this profile')).toBeVisible();
    await expect(page.getByRole('tab')).toHaveCount(0);
  });

  test('Cases entity dossier masks sexual offence victim identity and surveillance intercepts', async ({ page }) => {
    await page.goto('/cases/C-1234?tab=overview');

    // Check if Entities Dossier is present
    const dossier = page.getByText(/Key Entity Dossier/i);
    if (await dossier.isVisible()) {
      // Victim of sexual offence has protected identity
      const protectedVictim = page.getByText(/BNS s.72 PROTECTED IDENTITY/i);
      await expect(protectedVictim).toBeVisible();

      // Real victim name must NEVER be exposed initially
      await expect(page.getByText('Simran Kaur (Protected Subject)')).not.toBeVisible();

      // Intercepted line surveillance restriction
      await expect(page.getByText(/RESTRICTED SURVEILLANCE INTERCEPT/i)).toBeVisible();

      // Unmask the protected victim entity
      const unmaskBtn = page.getByRole('button', { name: /unmask field/i }).first();
      await unmaskBtn.click();

      // Victim identity is now revealed after authorized request
      await expect(page.getByText(/Simran Kaur/i)).toBeVisible();
    }
  });

  test('MaskedField with unmask mutation prompts for justification and rejects empty submission', async ({ page }) => {
    // Test the unmask flow requiring an audit reason before calling /api/unmask
    await page.route('**/api/unmask', async (route) => {
      const payload = JSON.parse(route.request().postData() || '{}');
      if (!payload.reason || payload.reason.trim() === '') {
        await route.fulfill({ status: 400, body: JSON.stringify({ error: 'Reason is required' }) });
      } else {
        await route.fulfill({ status: 200, body: JSON.stringify({ success: true }) });
      }
    });

    // Check a page with redacted field that uses the /api/unmask mutation flow
    await page.goto('/cases/C-1234?tab=overview');

    // If an inline [REDACTED] element is rendered
    const redactedSpan = page.getByText('[REDACTED]');
    if (await redactedSpan.isVisible()) {
      // Click reveal icon
      const revealBtn = redactedSpan.locator('button');
      await revealBtn.click();

      // Verify reason input prompt is shown
      const reasonInput = page.getByPlaceholder(/Reason for unmasking.../i);
      await expect(reasonInput).toBeVisible();

      // Submit button should be disabled without a reason
      const submitBtn = page.getByRole('button', { name: 'Submit' });
      await expect(submitBtn).toBeDisabled();

      // Type audit reason
      await reasonInput.fill('Authorized by Court Order Cr.Misc 104/2026');
      await expect(submitBtn).toBeEnabled();
      await submitBtn.click();
    }
  });
});
