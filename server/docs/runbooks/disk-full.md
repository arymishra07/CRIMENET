# Disk full

1. What grew: `df -h`, `docker system df -v`.
2. **Old images:** `docker image ls`, then remove versions one by one. Keep the running one and the one before it.
3. **Logs:** the private installation keeps 10 files of 20 MB for each service. Do not empty them by hand: they may be
   needed for an incident.
4. **Backups on the same disk:** move them away.
5. **Evidence or database:** add space. Nothing in them may be removed to make room.

Never use `docker compose down -v`, `docker volume rm` or `docker system prune --volumes` here. They delete the evidence and
both databases.

While the disk is full, uploads fail and the database may stop. When there is room again, start the services and run
`bun run ops:status`.
