# Develop and release the TypeScript SDK

See the [npm README](README.md) for the public examples and the
[SDK reference](REFERENCE.md) for API behavior.


From the Agentopia repository root:

```bash
npm ci
npm test -- packages/typescript/tests/client.test.ts
npm run build:sdk
npm pack ./packages/typescript --pack-destination /tmp
node packages/typescript/tests/package-smoke.mjs /tmp/agentopia-trust-sdk-0.2.0.tgz
```

Release 0.2.0 requires the deployed single-score schema 3.0 backend. Publish only
after that service is ready; existing published SDKs use the earlier paired response.

The package has no runtime dependencies. Building or packing from
source requires the repository's development dependencies; installing the
published tarball does not run a build. Its README includes captured example
output for display on the npm package page; npm does not execute the example.

After validating the tarball, authenticate to npm and publish that same artifact:

```bash
npm login
npm whoami
npm publish /tmp/agentopia-trust-sdk-0.2.0.tgz --access public
```

Install `agentopia-trust-sdk@0.2.0` in a clean project after publication and run
the example to verify the registry artifact. Package name availability and
publishing permissions must be confirmed at release time.
