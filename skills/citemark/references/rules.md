# What each rule means

`FAIL` either keeps Google from using the page or says something untrue. `WARN` needs a look and may be fine.

## Can Google index and quote it?

| Rule | Means | Fix |
| :- | :- | :- |
| `status` | The page doesn't answer 200, or not at all. | Fix the route, or the link that leads to it. |
| `robots-txt` | robots.txt stops Googlebot. | Narrow the rule in `app/robots.ts`. For a private page, `noindex` or a login works better: a blocked page can still be indexed by its address alone. |
| `noindex` | A meta tag or `X-Robots-Tag` header keeps it out of Search. | Ask the user first. If it should be public, look in the page, its layouts, the Next.js config and the middleware. |
| `nosnippet` | Google can't show or use the text, so it can't appear in AI Overviews or AI Mode. | Remove it, unless it is a deliberate choice. |
| `max-snippet` | A cap on how much text Google can use. | Remove the cap or use `-1`. |
| `data-nosnippet` | Part of the page is barred from snippets and AI answers. | Keep it only on text that shouldn't be quoted. |
| `canonical` | The page names another address as the original, or a broken one. | Set `metadataBase` in the root layout, and a canonical on each page, never in a shared layout. |
| `sitemap` | No sitemap, or pages missing from it. | Generate it from the same data as the routes. |

## Is the content in the HTML?

Google can run JavaScript, so these pages aren't always invisible. But rendering comes later, can fail, and many other crawlers don't do it.

| Rule | Means | Fix |
| :- | :- | :- |
| `empty-html` | Fewer than 20 words of main content. | Render it on the server. |
| `client-only` | Part of the page is left to the browser, usually by `useSearchParams`, `ssr: false` or an error during rendering. | Find the part. If it carries content, render it on the server. |
| `thin-html` | Fewer than 80 words. | Often fine. Compare with what the browser shows. |
| `dynamic-part` | The build holds only the static part of this page. | Check it with `--url` on a running production server. |
| `stale-build` | Source files are newer than the build. | Build again. |

## Is it clear?

| Rule | Means | Fix |
| :- | :- | :- |
| `title`, `description` | Missing. | Say what this page offers, in the words on the page. |
| `duplicate-title`, `duplicate-description` | Several pages share one. | Give each its own. A `title.template` in the layout adds the brand. |
| `placeholder` | Starter text or lorem ipsum is still there. | Replace it with real text, or remove it. |
| `h1`, `headings` | No main heading, or a long page without subheadings. | Use headings that say what each section answers. |
| `links` | `<a>` without `href`. | Use `<Link href>`. Use a `<button>` for actions. |
| `alt` | An image without `alt`. | Describe it. Use `alt=""` if it is decoration. |

## Is it true?

| Rule | Means | Fix |
| :- | :- | :- |
| `schema-mismatch` | JSON-LD says something a reader can't see. Prices, ratings, reviews and FAQ answers fail; headlines, authors and dates warn. | Show it on the page if it is true. If not, remove it. Accordions often cause this, because closed panels are missing from the HTML. |
| `schema-invalid` | JSON-LD that can't be parsed. | Use the pattern in [nextjs.md](nextjs.md). |
| `new-figure` | A figure or date that wasn't on the site when the record was saved. | Find its source, then `--allow` it. Otherwise remove it. |
| `lost-text` | A sentence from the record is gone or heavily rewritten. | Put it back unless the change was meant. |
| `page-gone` | A page in the record wasn't checked this time. | Check the route still exists and the `--private` flags are the same. |

## Known limits

- Rounded figures don't match: a rating count of 1,243 in JSON-LD and "1.2k" on the page is reported.
- Dates are matched in ISO form, in digits, and with English month names.
- Text hidden by a CSS class counts as visible. Only `hidden` and inline styles are recognised.
- Invented claims written in words aren't detected.
