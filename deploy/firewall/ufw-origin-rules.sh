#!/usr/bin/env bash
# Encounter Sumatra - Origin Firewall Hardening (UFW)
# Locks ports 80/443 exclusively to Cloudflare Proxy IPs + verified DOKU webhook IPs.
set -euo pipefail

SSH_PORT="${SSH_PORT:-22}"
# Optional comma-separated verified DOKU production/sandbox egress CIDRs
DOKU_WEBHOOK_IPS="${DOKU_WEBHOOK_IPS:-}"

echo "[ufw] Resetting UFW rules to secure defaults..."
ufw --force reset
ufw default deny incoming
ufw default allow outgoing

# Allow SSH (rate-limited)
ufw limit "${SSH_PORT}/tcp" comment 'SSH rate-limited access'

# Fetch current Cloudflare IPv4 & IPv6 ranges
CF_IPV4=$(curl -fsSL https://www.cloudflare.com/ips-v4)
CF_IPV6=$(curl -fsSL https://www.cloudflare.com/ips-v6)

for cidr in ${CF_IPV4}; do
  ufw allow proto tcp from "${cidr}" to any port 80,443 comment 'Cloudflare IPv4'
done

for cidr in ${CF_IPV6}; do
  ufw allow proto tcp from "${cidr}" to any port 80,443 comment 'Cloudflare IPv6'
done

# Allow direct DOKU webhook egress IPs if configured (bypass Cloudflare if needed)
if [[ -n "${DOKU_WEBHOOK_IPS}" ]]; then
  IFS=',' read -ra DOKU_CIDRS <<< "${DOKU_WEBHOOK_IPS}"
  for cidr in "${DOKU_CIDRS[@]}"; do
    cidr_trimmed="$(echo "${cidr}" | xargs)"
    if [[ -n "${cidr_trimmed}" ]]; then
      ufw allow proto tcp from "${cidr_trimmed}" to any port 443 comment 'DOKU Webhook Egress'
    fi
  done
fi

ufw --force enable
ufw status verbose
