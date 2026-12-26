## Agent skills

### Node runtime

- Development, checks, installation, and production use Node.js 26.15.1. Keep `.node-version`, `.nvmrc`, and both package manifests aligned when deliberately changing it.
- Use npm from the selected Node installation. Do not change shared Node installations or other projects to select this bot's runtime.
- Run `npm ci` and `npm run check` before deployment, then verify the running Node version and readiness with `./scripts/remote health --json`.
- Code rollback does not change Node. Before changing the private remote `nodePath`, preserve an owner-only rollback `.translationbot-remote.json` in an ignored directory and retain the prior runtime until the new release is verified.

### TranslationBot runtime operations

- For concise production requests such as "restart it", use the operator-workstation `./scripts/remote restart` wrapper. Use `health`, `status`, `start`, `stop`, `logs`, `update`, or `deploy` for the matching remote operation. Prefer `health` over `status` when the request asks whether Discord, translation backends, caches, queues, or the active release need attention.
- The SSH destination, account, executable path, and project path belong only in the ignored owner-only `.translationbot-remote.json` file. Never put those values in tracked files, public issues, pull requests, commit messages, or user-facing bot output.
- Do not expose operational controls through Discord, invoke host-local launchd scripts on the operator workstation, or start a second manual `npm start` process.
- A remote update only fast-forwards the clean source checkout. Follow it with the health-checked release deployment to activate the new commit.

### Issue tracker

Issues and specs are tracked in this repository's GitHub Issues. See `docs/agents/issue-tracker.md`.

### Domain docs

This repository uses a single-context domain-documentation layout. See `docs/agents/domain.md`.
