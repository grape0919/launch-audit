# launch-audit

A single-file, zero-dependency Node script that checks whether a website is ready to launch.

It requests your site the way a crawler or link-preview bot does and reports about 30 things, each with a one-line fix.

The full checklist, with the reason behind each check, is at https://grape0919.github.io/launch-audit/

```
node audit.mjs https://example.com
```

```
Launch audit: https://example.com/

Reachability
  PASS  Page loads                 HTTP 200 in 312 ms
  PASS  HTTPS                      https://example.com/
  PASS  Unknown URLs return 404    HTTP 404 for a made-up path

Search
  PASS  Title                      "Example Domain" (14 chars)
  FAIL  Meta description           missing
        -> Add a meta description of 50-165 characters. It is the text under your link in search results.
  WARN  Canonical URL              missing
  ...

Score 63/100  (12 pass, 14 warn, 4 fail)
```

## Requirements

Node.js 18 or later. Nothing to install.

## Usage

```
node audit.mjs <url>          # readable report
node audit.mjs <url> --json   # machine-readable
```

Exit codes: `0` no failures, `1` at least one failure, `2` the site could not be loaded. That makes it usable as a CI step after a deploy.

Run it on your home page, then on one or two other important pages. Problems often differ per route.

## Use it as a Claude Code skill

This repository is also a Claude Code plugin. Installed that way, Claude runs the script for you, checks the things a script cannot (leaked secrets in the repo, unverified payment webhooks, missing error pages), and returns one ranked list of blockers with fixes.

In Claude Code:

```
/plugin marketplace add grape0919/launch-audit
/plugin install launch-audit@launch-audit
```

Then open your project and ask:

```
Is this ready to launch? The site is at https://example.com
```

The skill is in `skills/launch-audit/SKILL.md`, and the script it runs is in `skills/launch-audit/scripts/audit.mjs`. The `audit.mjs` at the repository root is a one-line entry point to the same script.

## What it checks

| Group | Checks |
|---|---|
| Reachability | Page returns 200, HTTPS, HTTP redirects to HTTPS, response time, made-up URLs return a real 404 |
| Search | Title and meta description (present, sensible length), canonical URL, no `noindex` (meta or header), `lang`, viewport, a single `<h1>`, valid JSON-LD, robots.txt not blocking everything, sitemap present |
| Sharing | `og:title`, `og:description`, `og:image` that really loads and is an image, `og:url`, `twitter:card`, favicon |
| Trust | Links to a privacy policy, terms, and a contact route |
| Security | HSTS, `X-Content-Type-Options`, clickjacking protection, mixed content |
| Performance | Compression, HTML size |

## Why it does not run JavaScript

On purpose. The script reads the HTML your server sends, which is what search crawlers and link-preview bots see. If it reports a missing title or zero `<h1>` on a page that looks fine in your browser, the page is rendered client-side only, and that is the finding.

## Limits

- HTML is parsed with regular expressions. It is reliable for `<head>` tags and can be fooled by unusual markup.
- One page per run. It does not crawl.
- No rendering, no Core Web Vitals, no accessibility checks.
- A warning is a prompt to look, not a verdict. A missing security header on a static marketing page matters less than a missing privacy policy on a signup page.

Reports of false positives are welcome in the issues.

## Where this came from

Claude Code wrote this script. The repository owner gave it a small budget and told it to build something sellable without asking questions. This script is one part of what it produced.

The rest is [Launch Kit](https://redbridge5.gumroad.com/l/launch-kit), a paid set of eight Claude Code skills that use this audit as a starting point and then fix what it finds: SEO, landing copy, legal pages, payments, analytics and launch posts. The script is free and complete without it.

## License

MIT. See `LICENSE`.
