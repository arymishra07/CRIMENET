# CrimeNet — Client Code Patterns Guide

> **For AI assistants and human developers alike.**
> Read this file before writing or reviewing any client-side code in this repo.
> Every decision here is intentional — follow these patterns consistently.

---

## 1. Project Structure

```
app/             ← Next.js App Router pages (thin shells — no logic here)
features/        ← Feature folders, each self-contained
  auth/
    components/  ← UI components for this feature
    hooks/       ← TanStack Query hooks or custom hooks
    lib/         ← Non-component logic (auth client, route lists, session helpers)
components/      ← Shared/reusable UI components (shadcn/ui + custom)
lib/             ← Shared utilities (cn, etc.)
hooks/           ← Global shared hooks
```

**Rules:**
- `app/` pages are thin shells: they import from `features/` and render.
  No data fetching logic, no form state, no conditional rendering beyond
  layout belongs in an `app/` file.
- Feature folders are self-contained. `features/auth/` imports from
  `lib/` and `components/` but never from `features/dashboard/`.
- Cross-feature state lives in a shared hook in `hooks/`, not duplicated.

---

## 2. Auth Session — Server vs. Client Components

**Server components** — use `getSession()` from `features/auth/lib/auth-server.ts`:
```ts
// app/(protected)/dashboard/page.tsx
import { getSession } from '@/features/auth/lib/auth-server';

export default async function DashboardPage() {
  const session = await getSession(); // server-side, uses next/headers
  // ...
}
```

**Client components** — use `useSession()` from `features/auth/lib/auth-client.ts`:
```tsx
// features/dashboard/components/user-avatar.tsx
'use client';
import { useSession } from '@/features/auth/lib/auth-client';

export function UserAvatar() {
  const { data: session, isPending } = useSession();
  // ...
}
```

**Why two different patterns:** `getSession()` uses `next/headers` which only
works in Server Components / Route Handlers / Server Actions. Client components
can't call it — they use `useSession()` which hits the Better Auth session
endpoint from the browser.

---

## 3. Route Protection — Three Layers

The system has three complementary auth layers, applied in order:

| Layer | Where | Blocks |
|---|---|---|
| **Edge middleware** (`middleware.ts`) | Before ANY render | Unauthenticated navigation to protected routes |
| **Server component** (`requireAuth`) | Server render | Renders a protected page without a valid session |
| **`<CanAccess>`** component | Client render | Renders UI a lower-privilege role shouldn't see |

**Never rely on only one.** The edge middleware is the primary guard (blocks
unauthenticated access before the page loads); `<CanAccess>` is the secondary
guard (hides UI for the right role). Server-component `requireAuth` is the
belt-and-suspenders check between the two.

---

## 4. Protected Routes List

Add protected routes to `features/auth/lib/auth-routes.ts`:

```ts
export const protectedRoutes = [
  authRoutes.dashboard,
  '/workspace',
  // ← add new protected routes here
] as const;
```

The edge middleware (`middleware.ts`) uses `isProtectedRoute()` from this file.
**Both the middleware and the route must be updated together** when adding a
protected feature.

---

## 5. Edge Middleware — What It Does and Doesn't Do

`middleware.ts` checks for the Better Auth session cookie **by presence only** —
it does not verify the cookie's cryptographic signature or expiry. This is
intentional: the Edge Runtime doesn't have access to the auth secret, and every
API call to the server verifies the session fully anyway.

This means:
- An expired session cookie still passes middleware (the user lands on the page,
  then the API call fails → TanStack Query shows an error/redirect).
- A forged cookie passes middleware but fails on the first API call.

The middleware is a **UX guard** (no flash of protected content), not a security
boundary. The server's `requireAuth` middleware is the security boundary.

---

## 6. Naming Conventions

| Layer | File naming | Export style |
|---|---|---|
| Pages | `app/.../(feature)/page.tsx` | `default export` (Next.js requirement) |
| Feature components | `features/<feature>/components/<Name>.tsx` | named `export function` |
| Feature hooks | `features/<feature>/hooks/use-<name>.ts` | named `export function use<Name>` |
| Feature lib | `features/<feature>/lib/<name>.ts` | named exports |
| Shared components | `components/<category>/<Name>.tsx` | named `export function` |
| Shared hooks | `hooks/use-<name>.ts` | named `export function use<Name>` |

## 7. RBAC & <CanAccess> Gating Convention

Client-side role-based access control (RBAC) relies on lib/permissions.ts and the <CanAccess> component.

- Use <CanAccess resource="..." action="..."> to wrap UI elements that should only be visible to specific roles.
- lib/permissions.ts mirrors the backend's auth/rbac.policy.ts. It provides the RBAC_POLICY matrix and the hasAccess helper.
- Avoid hardcoding role checks in your components. Always use <CanAccess>. This keeps role definitions centralized.

## 8. Role-Aware App Shell Layout Convention

The primary layout for protected areas is app/(protected)/layout.tsx.

- We use shadcn's Sidebar as the core app shell.
- Navigation items inside the sidebar are strictly filtered using <CanAccess>.
- If an INSPECTOR signs in, they will seamlessly see only the nav items they have permission to access while ADMIN will additionally see Admin tools. No dead links to unbuilt or inaccessible pages should ever be rendered.
