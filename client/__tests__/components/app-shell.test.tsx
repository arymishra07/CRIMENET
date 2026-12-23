import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { AppShell } from '@/components/app-shell/app-shell';
import { adminItems, oversightItems, workItems } from '@/components/app-shell/nav-items';

vi.mock('next/navigation', () => ({ usePathname: () => '/cases', useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/features/auth/lib/auth-client', () => ({
  signOut: vi.fn(),
  useSession: () => ({ data: { user: { name: 'Sample inspector', role: 'INSPECTOR' } } }),
}));
vi.mock('@/lib/hooks/use-can', () => ({ usePermissions: () => ({ data: [{ resource: 'case', action: 'read' }] }) }));
vi.mock('@/features/core/components/theme-toggle', () => ({ ThemeToggle: () => null }));

describe('AppShell', () => {
  it('only links to pages that exist', () => {
    for (const item of [...workItems, ...oversightItems, ...adminItems]) {
      expect(existsSync(resolve(process.cwd(), `app/(protected)${item.href}/page.tsx`)), item.href).toBe(true);
    }
  });

  it('has a page for every place the API client sends a refused person', () => {
    const source = readFileSync(resolve(process.cwd(), 'lib/api/client.ts'), 'utf8');
    const targets = [...source.matchAll(/location\.href = '\/([a-z-]+)'/g)].map((match) => match[1]);
    expect(targets).toContain('forbidden');
    for (const target of targets) {
      const found = [`app/${target}/page.tsx`, `app/(auth)/${target}/page.tsx`].some((file) => existsSync(resolve(process.cwd(), file)));
      expect(found, `/${target}`).toBe(true);
    }
  });

  it('has no link to a /graph page, which does not exist', () => {
    for (const file of ['app/not-found.tsx', 'app/(protected)/cases/[caseId]/page.tsx']) {
      const source = readFileSync(resolve(process.cwd(), file), 'utf8');
      expect(source, file).not.toMatch(/href=[{"'`]+\/graph(?!-picker)/);
    }
  });

  it('shows what the role may open, and who is signed in', () => {
    window.matchMedia ??= (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as never;
    render(<AppShell>content</AppShell>);
    expect(screen.getByRole('link', { name: 'Cases' })).toHaveAttribute('href', '/cases');
    expect(screen.getByRole('link', { name: 'Home' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Users' })).not.toBeInTheDocument();
    expect(screen.getByText('Sample inspector')).toBeInTheDocument();
  });

  it('opens the go-to list with Ctrl+K and lists only screens the role may open', async () => {
    window.matchMedia ??= (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as never;
    window.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;
    Element.prototype.scrollIntoView ??= () => {};
    render(<AppShell>content</AppShell>);
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(await screen.findByPlaceholderText('Type a screen name')).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /Cases/ })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /Users/ })).not.toBeInTheDocument();
  });
});
