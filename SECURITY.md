# Security Policy

Responsible disclosure

If you find a security issue in this project, please report it privately to hej@eriksturesson.se with a clear proof-of-concept, impact, and suggested remediation. Do not open a public issue for vulnerabilities until a fix is available.

What we provide

- Local-first scanning: This tool does not transmit `.env` files or secrets by default.
- The default `npm audit` and `npm outdated` checks may contact configured registries and send dependency metadata; optional additional registry checks, package dry-run and dependency-tree export are disabled by default. Do not assume a default scan is offline. Disable the security/quality groups when network queries are inappropriate.

Maintainer contact

- Email: hej@eriksturesson.se
- Use PGP or encrypted email for sensitive information (PGP key not published in repo).

Fix and disclosure policy

- We aim to triage reports within 72 hours.
- After a fix is available, we'll prepare a public advisory and a patched release.

Operational notes

- Do not run the tool with elevated privileges in untrusted environments.
- Review `reports/` contents before sharing; treat them as sensitive artifacts.

## Release, SBOM and verification

Recommended CI release process (high level):

- Publish from the authorized GitHub-hosted Release workflow using npm Trusted Publishing (OIDC); no stored publish token.
- Commit and keep `package-lock.json` in the repo; run `npm ci --ignore-scripts` in CI.
- Generate a CycloneDX SBOM per release and attach it to the GitHub release.
- Optionally sign SBOMs/artifacts (Sigstore/cosign or GPG) to provide provenance.

Example notes for maintainers

- Configure npm Trusted Publisher for `eriksturesson/security-reporter`, workflow filename `release.yml`, with `npm publish` allowed. The release workflow grants `id-token: write` only to publication jobs and publishes only a verified tarball:

  ```bash
  # The release workflow uses a short-lived GitHub OIDC identity.
  npm publish release-out/*.tgz --ignore-scripts --registry https://registry.npmjs.org
  ```

- Generate SBOM in CI (example using Anchore Syft docker image):

  ```bash
  docker run --rm -v "${GITHUB_WORKSPACE}:/workdir" -w /workdir anchore/syft:latest -o cyclonedx-xml=sbom.xml .
  ```

Verifying artefacts (optional but recommended for consumers/CI)

- GPG‑signed Git tag verification:

  ```bash
  git fetch --tags
  git tag -v vX.Y.Z
  ```

- Verify SBOM/artifact signed with `cosign` (example using local public key):
  ```bash
  cosign verify-blob --key cosign.pub --signature sbom.xml.sig sbom.xml
  ```

Notes about signing

- Signing is not required for `npm install` to work; it is an additional provenance/integrity guarantee consumed by CI or enterprise pipelines that choose to verify signatures.
- If you enable keyless Sigstore (`cosign`) in GitHub Actions, the workflow needs `id-token: write` permission and an action that invokes `cosign` after authentication.

Security policy reminders

- After verifying trusted publishing, revoke the old npm publishing token and remove the unused GitHub secret. Do not disable maintainer 2FA.
- Require 2FA for all maintainers on npm and GitHub org accounts.
- Document the verification steps in this file so consumers and internal teams can opt into verification.

## Configuration trust and dependency risk

Executable auto-discovered JavaScript config is denied by default. `--allow-js-config` is for explicitly trusted projects only. JSON is data, but it can enable checks that call external tools. This scanner is not a sandbox; scan untrusted repositories in an isolated least-privilege environment with no production credentials. Do not treat successful output as proof that every security risk is absent.

The archived depcheck dependency was removed to address the GHSA-g3hv-75wg-m249 dependency chain. Its replacement uses bounded static parsing of source text; no project code/config execution or wildcard matching. It is a heuristic, not an exhaustive dependency graph. Verify the actual current installed-package audit before release.

Secret scanning never includes matched source text in its own finding details. Paths, line numbers and pattern names may still be sensitive. Custom project-local regular expressions are no longer loaded; built-in patterns are heuristic, not exhaustive. Treat all reports as sensitive and review before sharing.

Recovery uses the original release archive and published checksums/SBOM, not a new build. Recovery disables automatic provenance rather than attribute an older artifact to the current recovery commit; it compares the public registry archive byte-for-byte and tests both CLI commands after publishing.

Release inventory is allowlisted and checked before publishing. SHA256SUMS is attached alongside the release SBOM. The checksum is an integrity check, not an independently signed attestation. Do not create a release/tag until the maintainer has verified the intended commit and npm publishing authorization.
