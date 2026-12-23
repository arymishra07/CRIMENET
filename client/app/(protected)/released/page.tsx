import type { Metadata } from 'next';
import { ReleasedReports } from '@/features/released/components/released-reports';

export const metadata: Metadata = { title: 'Released reports' };

export default function ReleasedReportsPage() {
  return <ReleasedReports />;
}
