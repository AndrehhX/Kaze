#!/usr/bin/env bash
# Crea la VM de PanBot en Azure con SSH restringido a tu IP.
# Requiere: az CLI logueado (az login) y una clave pública SSH.
#
# Uso:
#   SSH_PUB=~/.ssh/panbot_azure.pub ./create-vm.sh
#   LOCATION=chilecentral ZONE=2 SIZE=Standard_B2ats_v2 ./create-vm.sh
#
# La suscripción tiene la política "Allowed resource deployment regions" que solo
# permite: canadacentral, brazilsouth, northcentralus, chilecentral, francecentral.
# De esas, B2ats_v2 (la que entra en las 750 h gratis) solo existe en
# chilecentral y northcentralus.
set -euo pipefail

RG="${RG:-rg-panbot}"
LOCATION="${LOCATION:-chilecentral}"
ZONE="${ZONE:-2}"
VM="${VM:-panbot-vm}"
SIZE="${SIZE:-Standard_B2ats_v2}"
ADMIN="${ADMIN:-panbot}"
SSH_PUB="${SSH_PUB:-$HOME/.ssh/panbot_azure.pub}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [[ ! -f "$SSH_PUB" ]]; then
  echo "No existe la clave pública: $SSH_PUB" >&2
  echo "Genera una con: ssh-keygen -t ed25519 -f ~/.ssh/panbot_azure -C panbot-azure" >&2
  exit 1
fi

echo "== Grupo de recursos =="
az group create --name "$RG" --location "$LOCATION" --output none

echo "== VM (sin reglas de entrada; solo salida) =="
az vm create \
  --resource-group "$RG" \
  --name "$VM" \
  --location "$LOCATION" \
  --zone "$ZONE" \
  --image Ubuntu2404 \
  --size "$SIZE" \
  --admin-username "$ADMIN" \
  --ssh-key-values "$SSH_PUB" \
  --public-ip-sku Standard \
  --os-disk-size-gb 30 \
  --storage-sku StandardSSD_LRS \
  --nsg-rule NONE \
  --custom-data "$SCRIPT_DIR/cloud-init.yaml" \
  --output json >/tmp/panbot-vm.json

IP="$(az vm show -d -g "$RG" -n "$VM" --query publicIps -o tsv)"
NSG="$(az network nsg list -g "$RG" --query "[?contains(name,'$VM')].name | [0]" -o tsv)"
MY_IP="$(curl -fsS https://api.ipify.org)"

echo "== Abriendo SSH solo para $MY_IP =="
az network nsg rule create \
  --resource-group "$RG" \
  --nsg-name "$NSG" \
  --name allow-ssh-my-ip \
  --priority 1000 \
  --access Allow \
  --protocol Tcp \
  --direction Inbound \
  --source-address-prefixes "$MY_IP/32" \
  --destination-port-ranges 22 \
  --output none

echo
echo "Listo."
echo "  IP:    $IP"
echo "  SSH:   ssh $ADMIN@$IP"
echo "  Bajar: az group delete -n $RG --yes   # borra TODO el grupo"
