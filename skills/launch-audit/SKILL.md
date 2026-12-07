---
name: launch-audit
description: Audit whether a web product is ready to launch, covering the live site (reachability, search indexing, share previews, trust pages, security headers) and the repository (secrets, error handling, payment webhooks, environment config). Use when the user asks "is this ready to launch", "audit my site", "pre-launch check", "what am I missing before going live", or gives a URL and asks what is wrong with it.
---

# Launch audit

Produce a ranked list of what stands between this product and a safe launch. The output is a list of specific defects with fixes, ordered by how much each one costs the owner if left alone.

There are two halves. Run both when you can.

## Half 1: the live site

This skill ships a script, `scripts/audit.mjs`, in the same directory as this file. It needs Node 18 or later and has no dependencies. Run it against the production URL:

```
node <this skill's directory>/scripts/audit.mjs https://example.com --json
```

It checks about 30 things across Reachability, Search, Sharing, Trust, Security and Performance, and returns each as `pass`, `warn` or `fail` with a suggested fix. Exit code 1 means at least one failure.

Run it on the home page, and again on one or two other important pages (pricing, a typical content page). Problems often differ per route.

The script reads the HTML the server sends, without running JavaScript. That is deliberate: it is what crawlers and link-preview bots see. If the script reports a missing title or zero `<h1>` on a page that looks fine in a browser, the page is rendered client-side only, and that is itself the finding.

The script cannot judge these, so check them yourself:

- **The core flow works for a stranger.** If you have a browser tool, open the site logged out and walk signup through to the first useful action. Otherwise read the routes and say you could not test it live.
- **The page says what the product is.** Read the hero. If you cannot tell what it does and who it is for in five seconds, report that.
- **Mobile layout.** If you have a browser tool, check at 375 px wide.
- **The og:image actually looks right.** The script confirms it loads. Look at it if you can.

## Half 2: the repository

Search the code for each of these. Report only what you find evidence for.

**Secrets and config**
- Secret keys committed to the repository or shipped to the browser. Search for provider key prefixes (`sk_live`, `sk_test`, `whsec_`, private keys) and for secret values in variables exposed to the client (`NEXT_PUBLIC_`, `VITE_`, `PUBLIC_`).
- `.env` files tracked by git. Check `git ls-files | grep -i env`.
- An `.env.example` that lists every variable the app reads. Compare it with actual `process.env` / `import.meta.env` usage and list the gaps.
- Hard-coded `localhost` URLs in code paths that run in production.

**Money**
- Webhook handlers verify the provider's signature before trusting the payload.
- Webhook handlers are idempotent. The same event delivered twice must not grant access twice or double-count.
- Access is granted from the webhook or a server-side check, never from the client arriving at a "success" URL.
- Test-mode keys or product IDs are not referenced in production config.

**Failure handling**
- A custom 404 page and an error page exist.
- Some error reporting exists (Sentry or similar, or at least server logs the owner can read). With none, the owner learns about launch-day bugs from angry users.
- Forms and API routes that anyone can hit have basic abuse protection (rate limit, captcha, or auth).
- Transactional email (signup confirmation, password reset, receipt) is sent from a domain with SPF and DKIM configured. You cannot verify DNS from code, so list it as a question for the owner if email is used.

**Data**
- There is a backup or export path for the production database.
- Database migrations are committed and match the schema the code expects.

## Report

Write the result as a table sorted by severity, then a short summary. Use three levels:

| Level | Meaning |
|---|---|
| **Blocker** | A stranger cannot pay or cannot use it, the owner is exposed (leaked secret, unverified webhook, no privacy policy while collecting data), or search engines are locked out. |
| **Should fix** | Costs conversions or reach: missing share image, weak title, no analytics, slow response. |
| **Polish** | Worth doing after launch. |

For each item give: what is wrong, where (URL or `file:line`), and the fix in one sentence. Map script results into these levels using judgment: a script `fail` is usually a Blocker or Should fix, a `warn` is usually Should fix or Polish. A missing security header on a static marketing page is Polish. A missing privacy policy on a site with a signup form is a Blocker.

End with the count per level and the single most important thing to fix first. Then offer to fix the items you can fix in code.

## Rules

- Report the numbers the script gave you. Do not round a 61 up to "about 70".
- If a check could not run (site down, no browser tool, no repository access), say which and why. An unchecked item is not a pass.
- Do not pad the list. Ten real findings beat thirty generic ones.
