# What Google says

Checked on 15 December 2026. Google changes these pages, so open the source before relying on a detail.

## What a page needs

- **To be eligible**, a page must be indexed and allowed to show a snippet in Google Search. The site must also be included in Search Console's generative AI setting. Even then, nothing is guaranteed. [AI optimization guide](https://developers.google.com/search/docs/fundamentals/ai-optimization-guide)
- **The setting** is under Settings > Search generative AI. Include is the default, and a property can inherit its parent's choice. Excluding a site removes it from AI Overviews, AI Mode and AI features in Discover, and doesn't affect its ranking elsewhere in Search. [Search generative AI control](https://support.google.com/webmasters/answer/16908024)
- **`nosnippet`** also stops the text from being used in AI Overviews and AI Mode, and **`max-snippet`** limits how much can be used. [Robots meta tag](https://developers.google.com/search/docs/crawling-indexing/robots-meta-tag)
- **Structured data** must describe content that readers can see on the page. [Structured data policies](https://developers.google.com/search/docs/appearance/structured-data/sd-policies)

## What helps

From the [AI optimization guide](https://developers.google.com/search/docs/fundamentals/ai-optimization-guide):

- Original content with a point of view, first-hand experience or own data, and not a summary of what others have said. Google expects this to matter most in the long run.
- Accurate facts, kept up to date.
- Clear writing, with paragraphs, sections and headings made for people.
- Useful images and video next to the text.
- Crawlable pages, good page experience, and little duplicate content.
- For shops and local businesses, Merchant Center and Business Profile.

## What to skip

Google says these aren't needed for its Search, AI features included:

| Idea | Google's position |
| :- | :- |
| `llms.txt` and other AI files | Google Search ignores them. They do no harm if another service uses them. |
| Cutting content into chunks | Not required. There is no ideal page length. |
| Rewriting for AI, or adding every keyword variant | Not needed. Its systems understand synonyms. |
| A page for every variation of a search | Breaks the scaled content abuse policy when done to manipulate rankings or AI answers. |
| Paid or fake mentions elsewhere | Less helpful than it seems, and other systems block spam. |
| Special schema for AI | There is none. Ordinary structured data is still worth keeping for rich results. |
| `FAQPage` markup for rich results | Google stopped showing them in 2026 and removed the documentation. [Updates](https://developers.google.com/search/updates) |

## Seeing results

The [Generative AI performance report](https://support.google.com/webmasters/answer/16984139) in Search Console shows clicks and impressions from AI Overviews and AI Mode, by page, country and date. It may be missing for a site with too few impressions. Note the date a fix went live, then compare equal periods before and after. Other things change too, so a rise is a sign, not proof.
