# bindvo

The `bindvo` command uses @bindvo/sdk. Run it with Node 20+ and develop with Node 24.

Run `npx bindvo --help` to see commands.

## Local installation

From the public repository root, build the workspaces and install the standalone CLI archive.

```sh
npm install
npm run build --workspaces
node packages/cli/dist/cli.mjs health --json
npm pack --workspaces
npm install -g ./bindvo-1.0.0.tgz
```

## Credentials and profiles

```sh
bindvo login --profile reporting
bindvo config set reporting --api-version 2026-12-28
bindvo config use reporting
bindvo config list
bindvo profiles
bindvo whoami
bindvo logout --profile reporting
```

Login reads a hidden prompt or standard input. Prefer these over `--api-key` to avoid shell history. Config set accepts `--api-key`, `--api-version` and `--base-url`. Secrets are plaintext in `~/.config/bindvo/config.json` (0600 in a 0700 directory). Use a dedicated private directory for `BINDVO_CONFIG_PATH`. Config list reports whether a key exists. Logout removes that profile's stored key.

`--profile` overrides BINDVO_PROFILE and the active profile. BINDVO_API_KEY, BINDVO_BASE_URL and BINDVO_API_VERSION override saved settings. A command-line `--base-url` takes priority. Use only trusted API origins because requests include credentials.

## Commands

```sh
bindvo health
bindvo keys list
bindvo keys create --name Reports --scopes audit:read,transactions:read --environment test
bindvo keys rotate KEY_ID --overlap-seconds 300
bindvo keys revoke KEY_ID
bindvo webhooks list
bindvo webhooks create --url https://agency.example/events --events contract.requested,webhook.test
bindvo webhooks get ID
bindvo webhooks update ID --status disabled
bindvo webhooks rotate-secret ID --overlap-seconds 300
bindvo webhooks test ID
bindvo webhooks deliveries ID --all
bindvo webhooks redeliver ID --delivery-id DELIVERY_ID
bindvo webhooks delete ID
bindvo audit list --action api_key.created
bindvo network list
bindvo network create --counterparty-name Agency --connection-type agency
bindvo network delete ID
bindvo carriers list --category Life
bindvo contracts list
bindvo contracts create --carrier-slug SLUG --tier direct_automated --states NY
bindvo transactions list --limit 25 --output yaml
bindvo leads search --state NY --tier qualified_lead
bindvo leads quote --lead-ids ID1,ID2
bindvo leads purchase --lead-ids ID1,ID2 --dry-run
bindvo leads purchase --lead-ids ID1,ID2 --payment-method ach --idempotency-key ORDER_KEY
```

IDs also accept `--id`. Key and webhook creation or rotation can return one-time secrets. Save these securely. Use `--limit` (1–100), `--cursor` or `--all` for lists. All pages produce a single array. Piped output defaults to JSON. Choose `--json`, `--output table|json|yaml` or `--no-color` explicitly.

Quote and dry run assemble a packet without creating an order. They require portal marketplace access and the leads:purchase scope. A purchase requires card or ach and prompts before checkout. Use `--yes` only with explicit customer authorization. Persist a unique order key of 8–128 letters, digits, underscores or hyphens. Reuse it only for identical retries. The CLI makes one attempt per API request.

## Local webhook receiver

```sh
bindvo webhooks verify --file event.json --signature "$SIGNATURE" --secret "$SECRET"
bindvo webhooks listen --webhook-id ID --forward-to http://127.0.0.1:3000/events
bindvo listen --webhook-id ID --forward-to http://127.0.0.1:3000/events --interval 5000 --once
```

Verification reads raw bytes from stdin when you omit `--file` and exits 1 for invalid signatures. Both listen commands poll the same endpoint.

This polls delivery history without a tunnel. It posts signed payloads to the target with the original Bindvo-Signature and no API key. Use a trusted local receiver. Omit `--once` to poll continuously (default 5000 ms). Attempts are deduplicated within the process. Older signatures may fall outside the timestamp tolerance. Trigger a fresh test for verification.

## MCP and shell integration

```sh
bindvo mcp config --client claude --auth oauth
bindvo mcp config --client cursor --auth bearer
bindvo mcp config --client generic
bindvo completion bash
bindvo completion zsh
bindvo completion fish
bindvo --version
bindvo --version --check-update
```

OAuth uses Streamable HTTP discovery. Bearer templates contain a placeholder. Configure the actual credential with your client's secret manager. Source the completion output in the corresponding shell. Version checks contact npm only with `--check-update` or `BINDVO_CHECK_UPDATES=1` on the version command.

## Exit status

| Code | Meaning |
| --- | --- |
| 0 | Success or cancelled checkout |
| 1 | Unexpected error or conflict |
| 2 | Usage or validation |
| 3 | Authentication or scope |
| 4 | Missing resource |
| 5 | Rate limit, network or transient service failure |

Errors go to stderr. Run `npm test` here for local integration tests with a mock API.
