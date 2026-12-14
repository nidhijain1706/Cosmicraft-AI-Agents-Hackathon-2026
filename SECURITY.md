# Security & Secret Hygiene Policy

## Non-Negotiable Rules for All Contributors

1. **Zero secrets in Git:** Never commit `.env` files, LLM API keys, cloud credentials, database passwords, or private tokens—not even temporarily for debugging.
2. **Use `.env.example`:** Document required variable names with dummy/empty values in `.env.example`.
3. **Enable secret scanning:** Keep GitHub Secret Scanning and Push Protection enabled in repository settings.
4. **Validate untrusted inputs:** Sanitize user and external tool inputs before passing them to agent tools, shell commands, or database queries.

## If a Secret Is Accidentally Committed

1. **Revoke and rotate the key immediately** at the provider dashboard (OpenAI, Anthropic, Google, AWS, etc.).
2. Inform the team right away.
3. Scrub the commit from history before pushing (or purge history if already pushed).

## Reporting a Vulnerability

Do **not** open a public GitHub issue for security vulnerabilities. Contact the repository maintainers privately via GitHub Security Advisories or direct team channels.
