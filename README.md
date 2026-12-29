# Bindvo SDKs and CLI

Connect your agency or brokerage to the Bindvo insurance distribution API.
See the [API reference](https://bindvo.com/docs) and [OpenAPI 3.1 specification](https://bindvo.com/openapi.json).

## Install

```sh
npm i @bindvo/sdk
npx bindvo --help
pip install bindvo
```

## Install from GitHub

```sh
npm i https://github.com/jlo320si320-netizen/bindvo-sdk/releases/download/v1.0.0/bindvo-sdk-1.0.0.tgz
npm i -g https://github.com/jlo320si320-netizen/bindvo-sdk/releases/download/v1.0.0/bindvo-1.0.0.tgz
pip install "bindvo @ https://github.com/jlo320si320-netizen/bindvo-sdk/releases/download/v1.0.0/bindvo-1.0.0-py3-none-any.whl"
```

## TypeScript

```ts
import { BindvoClient } from "@bindvo/sdk";

const client = new BindvoClient({ apiKey: process.env.BINDVO_API_KEY });
for await (const carrier of client.carriers.iterate({ limit: 25 })) {
  console.log(carrier.slug);
}
```

## CLI

```sh
npx bindvo login
npx bindvo carriers list --limit 10 --json
```

## Python

```python
import os
from bindvo import Client

with Client(os.environ["BINDVO_API_KEY"]) as client:
    for carrier in client.carriers.iterate(limit=25):
        print(carrier["slug"])
```

Keep keys on your server. Give each integration only the scopes it needs.

## CI and releases

The CI and release workflows are in [.github/workflows](.github/workflows). Pull requests and manual Release runs are dry runs by default. Publishing by dispatch requires selecting a matching release tag and enabling `publish`.

- `py-v<version>` publishes the Python `bindvo` package to PyPI using trusted publishing.
- `npm-v<version>` publishes the TypeScript SDK and CLI to npm when `NPM_TOKEN` is configured.
- `v<version>` releases both. npm publishing is skipped if `NPM_TOKEN` is missing.

### Weekly SDK sync

Every Monday at 9 PM EST (10 PM EDT), or on manual dispatch from `main`, the sync checks the live OpenAPI specification and all pages of the public carrier directory. TypeScript exports `endpoints` and `partners`. Python exports `ENDPOINTS` and `PARTNERS`. Directory entries describe insurance product lines and do not imply named partnerships, direct carrier access or state availability.

Changes trigger a tested patch release via `py-v<version>` and the Release workflow, including npm when `NPM_TOKEN` is configured. Without changes the sync exits. If dispatch was interrupted, rerun the sync while the tagged commit is still at the tip of `main`. If a Release run already exists, rerun only its failed jobs.

## Development

Use Node 24 and run `npm install`, `npm run openapi:validate`, `npm run sdk:check` and `npm test`.
Run `node scripts/sync.mjs` to refresh both live snapshots locally without bumping versions. After editing [openapi.json](openapi.json) or [carriers.json](carriers.json), run `npm run sdk:generate`.
See [TypeScript](packages/sdk), [CLI](packages/cli) and [Python](packages/python) for package-specific instructions.

MIT © Bindvo
