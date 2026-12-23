# Insider Threat Program

This document outlines the purpose, procedures, and retention policies for the CrimeNet Insider Threat Program, in accordance with the SEI/CERT Common Sense Guide and CISA's Mitigation Guide.

## Purpose Limitation
The risk data collected by this program is strictly used for the detection, assessment, and management of insider threats within the system. It is **not** to be used for general performance reviews, disciplinary actions outside of security incidents, or any other unrelated purposes.

## Data Retention
- **Risk Scores**: Retained for 180 days to track trends and establish a peer baseline.
- **Audit Logs**: Retained as per the global audit retention policy (default 180 days).
- **Conflict Declarations**: Retained indefinitely while the user is active, plus 7 years post-departure.
- **Insider Cases**: Retained indefinitely as legal hold/evidence.

## Program Components

### 1. Define
- **Conflict of Interest (COI)**: Users must declare conflicts (relatives, associates) via secure hashed identifiers.
- **Acceptable Use**: Expected behaviors are defined in the mandatory monitoring notice at login.

### 2. Detect
- **Risk Engine**: Runs every 5 minutes, comparing user activity (views, downloads, search volumes) against their peer group (same role and station). Identifies anomalies like off-hours access, sequential enumeration, and unassigned case attempts.
- **Tripwires**: Synthetic decoy records that trigger immediate high-priority alerts upon access.
- **Random Review Queue**: A 5% sample of sensitive views and downloads is routed to an independent supervisor for legitimacy verification.

### 3. Assess
- **Audit Cell Analysis**: The audit cell receives heatmaps and alerts for high-risk users.
- **Silent Watch**: Suspect users may be placed on enhanced logging without their knowledge to gather further evidence.

### 4. Manage
- **Joiner-Mover-Leaver (JML)**: Automated webhook integration revokes access immediately upon transfer, suspension, or retirement.
- **Restrictions**: The audit cell can place temporary restrictions (e.g., export freeze, viewer-only mode) on a user, requiring dual approvals for integrity.
- **Prosecution Hand-off**: Confirmed insider cases generate a signed, ledger-anchored audit trail packet for departmental vigilance.
