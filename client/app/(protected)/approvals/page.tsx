import type { Metadata } from 'next';
import { AccessScreen } from '@/features/access/components/access-screen';

export const metadata: Metadata = { title: 'Access requests' };

export default function ApprovalsPage() {
  return <AccessScreen />;
}
