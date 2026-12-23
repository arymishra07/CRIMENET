import type { Metadata } from 'next';
import { HandInFiles } from '@/features/uploads/components/hand-in-files';

export const metadata: Metadata = { title: 'Hand in files' };

export default function HandInFilesPage() {
  return <HandInFiles />;
}
