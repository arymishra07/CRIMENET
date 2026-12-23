import { PageFrame } from '@/components/app-shell/page-frame';
import { SecondReaderSettings } from '@/features/admin/components/second-reader-settings';

export default function SecondReaderPage() {
  return (
    <PageFrame title="Second reader" description="An optional language model outside the network: what it may be asked, who approved it, and what it costs.">
      <SecondReaderSettings />
    </PageFrame>
  );
}
