# LiteLLM gateway for Railway (litellm-gateway project).
#
# The `-database` variant bakes the Prisma client + schema so the proxy can run
# `prisma migrate deploy` against DATABASE_URL (Neon) on boot — required for the
# /key/generate virtual-key + spend tables the control plane depends on.
#
# Config is baked in (env-keyed, no secrets). Secrets/DB come from Railway vars.
FROM ghcr.io/berriai/litellm-database:main-stable

COPY config.prod.yaml /app/config.yaml

EXPOSE 4000

# Base image ENTRYPOINT is `litellm`; these args are appended.
CMD ["--config", "/app/config.yaml", "--port", "4000", "--num_workers", "2"]
