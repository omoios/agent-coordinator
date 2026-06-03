# oh-my-pi coding agent, containerized.
#
# This puts the AGENT *inside* the sandbox — the production-shaped topology
# (cf. packages/sandbox-runtime running on Modal), as opposed to the
# host-drives-Docker prototype in the parent dir where oh-my-pi runs on the host
# and only shells into a container.
#
# Bun is the recommended runtime (>= 1.3.14). node/npm are included so the agent
# can also run Node target repos (e.g. the tiny-adder fixture) in-container.
FROM oven/bun:1.3.14-debian

# git           — oh-my-pi workspace/clone ops
# ca-certificates, curl — TLS + installer fallback
# rsync         — fast, safe seeding of mounted host auth
# nodejs, npm   — JS eval kernel + Node target repos
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      git ca-certificates curl rsync nodejs npm \
 && rm -rf /var/lib/apt/lists/*

# Install omp globally. With BUN_INSTALL=/usr/local its bin lands at
# /usr/local/bin/omp, already on PATH. Validate at build time.
ENV BUN_INSTALL=/usr/local
ENV HOME=/root
RUN bun add -g @oh-my-pi/pi-coding-agent@15.8.0 \
 && omp --version

WORKDIR /workspace
COPY entrypoint.sh /usr/local/bin/omp-entrypoint
RUN chmod +x /usr/local/bin/omp-entrypoint
ENTRYPOINT ["/usr/local/bin/omp-entrypoint"]
CMD ["--help"]
