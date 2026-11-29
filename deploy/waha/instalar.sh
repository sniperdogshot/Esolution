#!/usr/bin/env bash
# Instala o WAHA num servidor Ubuntu novo (AWS EC2, Oracle, VPS...).
# Uso (como root):
#   curl -fsSL https://raw.githubusercontent.com/sniperdogshot/Esolution/main/deploy/waha/instalar.sh \
#     | sudo bash -s -- "<WAHA_API_KEY>" "<URL do webhook com token>"
set -euo pipefail

API_KEY="${1:?Passe a WAHA_API_KEY como 1º argumento}"
WEBHOOK_URL="${2:?Passe a URL do webhook (https://.../api/waha?token=...) como 2º argumento}"
DIR=/opt/waha
REPO=https://raw.githubusercontent.com/sniperdogshot/Esolution/main/deploy/waha

echo "==> Instalando Docker"
if ! command -v docker >/dev/null; then
  curl -fsSL https://get.docker.com | sh
fi
systemctl enable --now docker

echo "==> Descobrindo o IP público"
TOKEN=$(curl -fsS -X PUT http://169.254.169.254/latest/api/token -H "X-aws-ec2-metadata-token-ttl-seconds: 60" 2>/dev/null || true)
IP=$(curl -fsS -H "X-aws-ec2-metadata-token: $TOKEN" http://169.254.169.254/latest/meta-data/public-ipv4 2>/dev/null || true)
[ -z "$IP" ] && IP=$(curl -fsS https://api.ipify.org)
DOMINIO="${IP//./-}.sslip.io"

echo "==> Baixando a configuração"
mkdir -p "$DIR/sessions"
cd "$DIR"
curl -fsSL "$REPO/docker-compose.yml" -o docker-compose.yml
curl -fsSL "$REPO/Caddyfile" -o Caddyfile

if [ ! -f .env ]; then
  SENHA_PAINEL=$(openssl rand -base64 18 | tr -d '/+=' | cut -c1-16)
  cat > .env <<ENV
WAHA_DOMINIO=$DOMINIO
WAHA_API_KEY=$API_KEY
WAHA_DASHBOARD_USERNAME=esolution
WAHA_DASHBOARD_PASSWORD=$SENHA_PAINEL
WHATSAPP_SWAGGER_USERNAME=esolution
WHATSAPP_SWAGGER_PASSWORD=$SENHA_PAINEL
WHATSAPP_HOOK_URL=$WEBHOOK_URL
ENV
  chmod 600 .env
fi

echo "==> Subindo o WAHA"
docker compose pull
docker compose up -d

set -a; . ./.env; set +a
cat <<FIM

============================================================
 WAHA instalado!
 Painel:   https://$WAHA_DOMINIO/dashboard
 Usuário:  $WAHA_DASHBOARD_USERNAME
 Senha:    $WAHA_DASHBOARD_PASSWORD
 (anote a senha; ela fica em $DIR/.env)

 Na Netlify, use:  WAHA_URL=https://$WAHA_DOMINIO
============================================================
FIM
