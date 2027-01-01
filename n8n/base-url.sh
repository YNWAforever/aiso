#!/usr/bin/env bash
# Sourced by the n8n scripts. Reads the server address from N8N_BASE_URL, checks
# it, and prints the API base. There is no default: Aiso currently connects to no
# n8n server, and this repository is public, so keep the address out of Git.
# Messages never repeat the value, which may hold something private.
n8n_api_base() {
  python3 - <<'PY'
import hashlib, os, re, sys

def refuse(reason):
    sys.exit('ERROR: ' + reason + ' No request was sent.')

value = os.environ.get('N8N_BASE_URL', '')
if not value.strip():
    refuse('N8N_BASE_URL is not set. Set it to the address of your n8n server.')
if not value.lower().startswith('https://'):
    refuse('N8N_BASE_URL must start with https.')
rest = value[len('https://'):]
if '@' in rest:
    refuse('N8N_BASE_URL must not contain credentials.')
match = re.fullmatch(r'([A-Za-z0-9.-]*[A-Za-z0-9]\.?)(:[0-9]{1,5})?((?:/[A-Za-z0-9._~-]+)*)/*', rest)
if not match:
    refuse('N8N_BASE_URL is not a plain server address.')
host, port, path = match[1].lower().rstrip('.'), match[2] or '', match[3]
if path.endswith('/api/v1'):
    refuse('N8N_BASE_URL must be the server address without /api/v1.')
# SHA-256 of the deleted server's host name, so the name itself is not kept here.
if hashlib.sha256(host.encode()).hexdigest() == 'c5f4fd2b99485d04fc28c210d2f49baf5eaccad1a46d74e024594131d418b8a1':
    refuse('N8N_BASE_URL points to the old n8n server, which was deleted.')
print('https://' + host + port + path + '/api/v1')
PY
}
