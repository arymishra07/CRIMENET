import '@testing-library/jest-dom';
import { vi } from 'vitest';

// Mock Next.js next-intl hooks
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

vi.mock('next-intl/server', () => ({
  getLocale: () => 'en',
  getMessages: () => ({}),
}));

vi.mock('next/font/google', () => ({
  Geist: () => ({ variable: 'geist-font' }),
  Geist_Mono: () => ({ variable: 'geist-mono' }),
  Noto_Sans: () => ({ variable: 'noto-sans' }),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));
