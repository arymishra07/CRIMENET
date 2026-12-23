# NTP Configuration (CERT-In Mandate)

CERT-In mandates synchronisation of all ICT systems clocks to NIC (National Informatics Centre) or NPL (National Physical Laboratory) servers.

## Chrony Config (`/etc/chrony/chrony.conf`)

```text
server samay1.nic.in iburst
server samay2.nic.in iburst
server time.nplindia.org iburst

# Disallow other servers
pool 0.pool.ntp.org offline
```

## Verification
Run `chronyc sources -v` and verify the `^*` is pointing to `nic.in` or `nplindia.org`.
