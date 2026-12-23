# Auth and Onboarding Flow

CrimeNet enforces an **invite-only** architecture to maintain zero-trust boundaries around onboarding. Public registration is permanently disabled. We utilize **better-auth** with the `admin` plugin to achieve this.

## Onboarding Lifecycle

### 1. Invitation (Admin Action)
An `ADMIN` securely authenticates and navigates to the User Management console (`/admin/users`). They fill out an invitation form that specifies:
- The user's **email**
- The intended **Role** (e.g., `INSPECTOR`, `AUDIT_LOGGER`)
- The target **Police Station ID** (required for `INSPECTOR`, `SUPERVISOR`, `STATION_HEAD`, `CYBER_SECURITY_HEAD` and `UPLOADER`).

A station head invites to the posts of the own station under Station (`/station`).

The backend creates an `InvitedUser` record with an expiration. (In production, an email dispatcher would fire off the securely signed invitation token link).

### 2. Registration (Invited User Action)
The invitee accesses the registration portal (e.g., `/sign-up?token=XYZ`). The UI submits the desired credentials to the backend alongside the token.
- The `better-auth` admin plugin intercepts the sign-up request.
- It validates the token against the `InvitedUser` table.
- If valid, the user's `User`, `Account`, and `Session` records are generated, mapped precisely to the `role` and `policeStationId` specified in the initial invitation.
- The `InvitedUser` record is then consumed/invalidated to prevent replay attacks.

### 3. Session Security
Sessions are stored in Postgres via the `Session` model. They are stateful, meaning an `ADMIN` can immediately revoke an `INSPECTOR`'s session dynamically, instantly terminating their access to the platform without waiting for a JWT to naturally expire.

### 4. Zero-Trust Access
If an invited user makes an API request to a high-level endpoint (e.g., `POST /api/evidence/upload`), their identity is verified both via their session token and an optional short-lived API key check facilitated by the `zero-trust-gateway.middleware.ts` integration.
