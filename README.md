# citemark

A Claude Code plugin that gets your Next.js site ready for Google's AI answers. It finds what stops Google from reading, indexing and quoting your pages in AI Overviews and AI Mode, fixes it in your code, and checks the result.

## Install

```bash
claude plugin marketplace add BokijonovM/citemark
claude plugin install citemark@citemark
```

You need Node 18 or later. There is nothing else to install.

## Use

Open your Next.js project in Claude Code:

| Command | What it does |
| :- | :- |
| `/citemark audit` | Builds your site, checks every page and reports the problems. Changes nothing. |
| `/citemark audit https://example.com` | Checks a live site, up to 25 pages. |
| `/citemark fix` | Fixes the problems in your code, builds again and shows before and after. |

If another plugin uses the same short name, type `/citemark:citemark` instead.

## What it checks

- **Blocked pages:** robots.txt, `noindex`, `nosnippet`, and canonicals that point to the wrong page
- **Missing content:** text that only appears after JavaScript runs
- **Unclear pages:** missing or repeated titles, starter text, links Google can't follow, sitemap gaps
- **Untrue data:** prices, ratings, reviews and answers in JSON-LD that readers can't see on the page

## It doesn't make things up

Before `fix` edits anything, citemark records every figure on your site. Afterwards, any number or date that wasn't there before fails the check until it has a source. Claims written in words can't be checked this way, so read the changes before you publish them.

## What it won't do

- Promise a citation. Nobody can, and Google doesn't guarantee one.
- Add `llms.txt`, AI-only rewrites or special AI schema. [Google says it ignores them or doesn't need them.](https://developers.google.com/search/docs/fundamentals/ai-optimization-guide)
- Create a page for every search phrase, which breaks Google's spam policy.

## Use the checker on its own

It also works without Claude, for example in CI after `next build`:

```bash
node skills/citemark/scripts/citecheck.mjs path/to/project --private "/login" --private "/admin/*"
```

It exits with 1 when something fails and 2 when it couldn't check. Every rule is explained in [rules.md](skills/citemark/references/rules.md).

## Limits

- `fix` supports Next.js only. `audit` works on any live site.
- Pages rendered per request aren't in the build, so citemark starts your site to check them.
- It doesn't measure AI traffic yet. Until it does, use the [Generative AI performance report](https://support.google.com/webmasters/answer/16984139) in Search Console.

## Development

```bash
node --test
claude --plugin-dir .
```

The audit and fix commands, and the idea of a checker script behind them, are inspired by [Hallmark](https://github.com/nutlope/hallmark).

MIT license
