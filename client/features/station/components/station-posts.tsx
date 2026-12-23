'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { ErrorState, LoadingState, Note, Panel } from '@/features/cases/components/states';
import { formatIST, humanise } from '@/features/cases/lib/format';
import { roleName } from '@/lib/roles';
import { useAppointments, useStationStep, type Appointments } from '../api/station';

function Roles({ roles, value, onChange, label }: { roles: string[]; value: string; onChange: (role: string) => void; label: string }) {
  return (
    <NativeSelect aria-label={label} value={value} onChange={(event) => onChange(event.target.value)}>
      {roles.map((role) => <NativeSelectOption key={role} value={role}>{roleName(role)}</NativeSelectOption>)}
    </NativeSelect>
  );
}

function Post({ post, roles }: { post: Appointments['posts'][number]; roles: string[] }) {
  const [role, setRole] = useState(post.role);
  const [ending, setEnding] = useState(false);
  const step = useStationStep();
  const who = post.name ?? post.email;
  return (
    <li aria-label={who} className="space-y-2 py-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium">{who}</p>
          <p className="text-xs text-muted-foreground">
            {roleName(post.role)}. {post.name ? `${post.email}. ` : ''}{humanise(post.status)}. Invited {formatIST(post.invitedAt)}.
          </p>
        </div>
        {post.mayChange && (ending ? (
          <span className="flex gap-2">
            <Button size="sm" variant="destructive" disabled={step.isPending} onClick={() => step.mutate({ path: 'appointments/{id}/revoke', id: post.id })}>Take away the access of {who}</Button>
            <Button size="sm" variant="outline" onClick={() => setEnding(false)}>Keep</Button>
          </span>
        ) : (
          <span className="flex flex-wrap items-center gap-2">
            <Roles roles={roles} value={role} onChange={setRole} label={`Designation of ${who}`} />
            <Button size="sm" variant="outline" disabled={role === post.role || step.isPending} onClick={() => step.mutate({ method: 'PATCH', path: 'appointments/{id}/role', id: post.id, body: { role } })}>Change</Button>
            <Button size="sm" variant="outline" onClick={() => setEnding(true)}>Take away</Button>
          </span>
        ))}
      </div>
      {step.isError && <p role="alert" className="text-destructive">{step.error.message}</p>}
      {step.isSuccess && <p role="status" className="text-verified">{step.data}</p>}
    </li>
  );
}

/** The posts of the station, for its head. The others are filled by an administrator. */
export function StationPosts() {
  const posts = useAppointments(true);
  const invite = useStationStep();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('INSPECTOR');
  return (
    <Panel title="Posts of the station">
      {posts.isPending ? <LoadingState label="Loading the posts..." /> : posts.isError ? (
        <ErrorState title="The posts could not be loaded" message={posts.error.message} onRetry={() => void posts.refetch()} />
      ) : (
        <>
          <form
            aria-label="Appoint somebody"
            className="flex flex-wrap items-end gap-2 text-sm"
            onSubmit={(event) => {
              event.preventDefault();
              invite.mutate({ path: 'appointments', body: { email: email.trim(), role } }, { onSuccess: () => setEmail('') });
            }}
          >
            <label className="space-y-1 font-medium">
              Email address
              <Input type="email" value={email} onChange={(event) => setEmail(event.target.value)} />
            </label>
            <Roles roles={posts.data.roles} value={role} onChange={setRole} label="Designation" />
            <Button type="submit" size="sm" disabled={!email.trim() || invite.isPending}>Appoint</Button>
          </form>
          <Note>No email is sent. Ask the person to sign in with this address. An administrator appoints to every other designation.</Note>
          {invite.isError && <p role="alert" className="text-sm text-destructive">{invite.error.message}</p>}
          {invite.isSuccess && <p role="status" className="text-sm text-verified">{invite.data}</p>}
          <ul className="divide-y">{posts.data.posts.map((post) => <Post key={`${post.id}:${post.role}:${post.status}`} post={post} roles={posts.data.roles} />)}</ul>
        </>
      )}
    </Panel>
  );
}
