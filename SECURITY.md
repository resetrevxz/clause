# Security Policy

## Reporting a Vulnerability

If you discover a security or privacy vulnerability in Clause, please **do not** open a public issue with exploit details.

Instead, report it privately via GitHub Security Advisories (**Security → Report a vulnerability** on this repository) with:
- A clear description of the issue and impact
- Minimal reproduction steps
- Affected file(s) or version

We aim to acknowledge reports within 72 hours and coordinate a fix before public disclosure.

## Security Model

- **No remote backend:** Clause runs locally in Chrome. Policy text leaves your device *only* when:
  1. Checking a domain's public grade on `api.tosdr.org` (domain name only, no page text),
  2. Calling the optional local `opencode` CLI bridge you explicitly install, or
  3. Calling an optional BYOK API endpoint you explicitly configure in Settings.
- **Native Messaging scoping:** `native-host/install-host.ps1` registers `com.clause.opencode` under `HKCU` (current user only, no admin required) and restricts `allowed_origins` to your single 32-character Extension ID.
- **No silent model downloads:** Clause never invokes Chrome Built-in AI (`LanguageModel` / `Summarizer`) or downloads model weights.
- **Local secrets hygiene:** Never commit `native-host/com.clause.opencode.json` or any BYOK API keys.
