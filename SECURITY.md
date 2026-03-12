# Security Policy

## Supported Versions

Security fixes are prioritized for the latest code on `main`.

## Reporting a Vulnerability

- Please report suspected vulnerabilities privately via GitHub Security Advisories for this repository.
- Include reproduction steps, affected components, and impact details.
- Do not open public issues for sensitive vulnerabilities before maintainers have reviewed them.

## Secrets and Credentials

- Never commit real credentials to this repository (API keys, tokens, private keys, or real `.env` values).
- Use local untracked environment files for development and deployment platform secret managers for production.
- If a secret is exposed, rotate it immediately at the provider and replace it with a placeholder in git history going forward.
