.PHONY: up down reset logs ps env

env:
	bun scripts/setup-env.ts

up:
	bash scripts/dev-up.sh

down:
	docker compose down

# Removes this project's volumes (all local data).
reset:
	docker compose down -v

logs:
	docker compose logs -f --tail=100

ps:
	docker compose ps
