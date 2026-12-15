---
name: citemark
description: "Audits and fixes a Next.js site so Google can read, index and quote its pages in AI Overviews and AI Mode. Use when the user names citemark, or asks why a Next.js site is missing from Google's AI answers, or wants it made ready for them. `audit` reports and changes nothing; `fix` edits the repo."
argument-hint: "audit [path or url] | fix [path]"
allowed-tools: Bash(node "${CLAUDE_SKILL_DIR}/scripts/citecheck.mjs" *)
---

# citemark

Gets a Next.js site ready for Google's AI answers: pages Google can read, index and quote, saying only what is true.

Arguments: `$ARGUMENTS`

- `audit [path or url]`: find the problems, change nothing. This is the default when no verb is given.
- `fix [path]`: audit, then edit the repo, then prove the result with the same checks.
- `measure`: not in this version. Point to the Generative AI performance report in Search Console, which shows AI clicks and impressions per page.

## The floor

These hold in every run. No request for better results waives them.

1. **Invent nothing.** No figure, date, price, review, rating, quote, customer, award, credential or author that the user or the project hasn't supplied. When a page needs a fact you don't have, ask for it or leave it out. Never write a placeholder that could ship.
2. **Structured data repeats the page.** Every claim in JSON-LD is also in the visible text.
3. **Never open a private page.** Don't remove `noindex`, a robots.txt rule or a login from a page until the user confirms it should be public.
4. **Promise nothing.** Google doesn't guarantee crawling, indexing or citations. Say what is fixed, never that a page will now appear or rank. Give no score.
5. **Skip what Google ignores.** No `llms.txt`, "AI-only" rewrites, content chunking, special AI schema or keyword variants, and no page per search phrase, which breaks the spam policy. If the user asks for one, give the reason from [references/google.md](references/google.md).
6. **Finish on a clean check.** `fix` isn't done until the checker has run on a fresh build. If it couldn't run, say so first.

## The checker

It reads the HTML the site really serves, before any JavaScript runs:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/citecheck.mjs" <project>                          # after next build
node "${CLAUDE_SKILL_DIR}/scripts/citecheck.mjs" --url <address> --crawl 25         # a running or live site
```

Pass `--private "/login"` for each page meant to stay out of search. `--help` isn't needed: run it with no arguments for every option. Exit code 1 means failures, 2 means it couldn't check. Each rule and its fix is in [references/rules.md](references/rules.md).

It can't judge whether the writing is any good, and it only catches invented *figures* and *dates*. Invented names, quotes and claims in words are yours to prevent.

## Audit

1. **Look at the project.** Read `package.json`, the Next.js config, the root layout, `robots`, `sitemap`, and the list of routes. If it isn't Next.js, say that `fix` doesn't support it, and offer an audit by URL.
2. **Get real HTML.** Given a URL, use `--url` with `--crawl 25`. Given a project, run its own build script, then the checker on the folder. If the build fails, report the error and stop: that comes first. For routes listed as NOT checked or as `dynamic-part`, start the production server on a free port, check one or two real pages of each with `--url`, then stop the server. Don't use `next dev`: its HTML differs.
3. **Sort out the private pages.** Login, account, admin, cart, checkout, thank-you and internal search pages should stay out of search. Pass them with `--private` and list them in the report. Ask about any you can't place.
4. **Find the cause in the code.** One mistake in a layout shows up on every page. For each finding, give the file and line to change.
5. **Read the three to five pages that matter most** as a customer would, and answer:
   - Does the page answer its main question early and plainly, in text?
   - Does it contain anything a reader couldn't get elsewhere: first-hand experience, own data, real examples, a clear position?
   - Are facts such as prices, dates and names current, and the same on every page?
   - Is any important fact only in an image, a video, or a tab that isn't in the HTML?
6. **Report**, in this form, and change nothing:

```markdown
**citemark audit** · <n> pages checked, <n> not checked (<why>)

**Blocks Google's AI answers**: <problem> · <pages> · `file:line` · <fix>
**Worth fixing**: same form
**Content**: what only the owner can add, as specific questions
**Check in Search Console**: Settings > Search generative AI is set to include the site
```

Put the most serious first, and leave out empty parts. The Search Console line always stays, because code can't show that setting.

## Fix

1. **Audit first**, steps 1 to 5. If the repo has uncommitted changes in files you need to edit, tell the user before touching them.
2. **Record the facts** on the fresh build, with the same `--private` flags as later:
   ```bash
   node "${CLAUDE_SKILL_DIR}/scripts/citecheck.mjs" <project> --save <project>/.citemark/before.json
   ```
3. **Ask once, only if you must:** which `noindex` pages should be public, the live address if it isn't in the project, and facts that only the owner knows. Meanwhile, do everything that doesn't depend on the answers.
4. **Fix the causes**, in this order, using [references/nextjs.md](references/nextjs.md). Follow the project's own style, and don't redesign or refactor.
   1. Blocked: robots.txt, `noindex`, `nosnippet`, wrong canonicals, wrong status codes.
   2. Missing: main content that only appears in the browser. Move the data fetching to the server and keep the interactive part as a small client component.
   3. Unclear: titles, descriptions, `<h1>`, headings, links without `href`, the sitemap.
   4. Untrue: structured data that doesn't match the page. Correct it or remove it. Add new structured data only when every value is already on the page.
5. **Edit the words lightly.** You may move an existing answer higher, turn a vague heading into a clear one, and put a fact that is already on the site where a reader needs it. Keep the author's voice. Show larger rewrites as suggestions instead of making them.
6. **Prove it.** Build again and compare:
   ```bash
   node "${CLAUDE_SKILL_DIR}/scripts/citecheck.mjs" <project> --against <project>/.citemark/before.json
   ```
   - `new-figure`: find the source in the project or in the user's words, then pass `--allow "<figure>"`. A figure that only the browser used to show counts as new once the server sends it; its source is the old code. No source means remove it. Never allow a figure just to get a pass.
   - `lost-text`: put it back unless you meant to change it.
   - Repeat until no failures remain, or only ones waiting for the user. Check per-request pages with `--url`. Run the project's own lint and tests if it has them.
7. **Report:** failures and warnings before and after, what changed by file, each figure you allowed and its source, what is left for the user, and the Search Console setting. Don't commit unless asked.
