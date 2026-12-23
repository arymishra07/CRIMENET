import { PageFrame } from '@/components/app-shell/page-frame';
import { AccountList, InvitationList } from '@/features/admin/components/account-lists';
import { InviteForm } from '@/features/admin/components/invite-form';

export default function AdminUsersPage() {
  return (
    <PageFrame title="Users" description="Who can sign in, what they may do, and who has been invited.">
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="space-y-8">
          <AccountList />
          <InvitationList />
        </div>
        <InviteForm />
      </div>
    </PageFrame>
  );
}
