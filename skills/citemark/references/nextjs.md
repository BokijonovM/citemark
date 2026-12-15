# Fixes in Next.js

Examples use the App Router. Check the installed version first, and match the project's style. In the Pages Router the same tags go in `next/head`, and data comes from `getStaticProps` or `getServerSideProps`.

## Address and canonicals

Set the live address once, in the root layout:

```tsx
export const metadata: Metadata = {
  metadataBase: new URL('https://acme.com'),
  title: { default: 'Acme', template: '%s | Acme' },
}
```

Never put `alternates.canonical` in a layout: every page below inherits it and points to the same address. Set it on each page:

```tsx
export const metadata: Metadata = {
  title: 'Pricing',
  description: '…',
  alternates: { canonical: '/pricing' },
}
```

For `[slug]` routes, do the same in `generateMetadata`, from the same data as the page. `metadata` and `generateMetadata` work only in server components. If the page file has `'use client'`, split it as shown below.

## Content that only appears in the browser

`'use client'` is not the problem: client components are still rendered to HTML on the server. These are:

- Data loaded in `useEffect`, SWR or React Query without data from the server
- `dynamic(() => …, { ssr: false })`
- `useSearchParams()`, which leaves everything up to the nearest `<Suspense>` to the browser on a static page
- Anything shown only after a `mounted` check
- Accordions and tabs that don't render closed panels

Load the data on the server and pass it down:

```tsx
// app/posts/page.tsx, a server component
export const metadata: Metadata = { title: 'Posts', alternates: { canonical: '/posts' } }

export default async function Page() {
  const posts = await getPosts()
  return <main><h1>Posts</h1><PostList posts={posts} /></main>
}
```

```tsx
// app/posts/post-list.tsx
'use client'
export function PostList({ posts }: { posts: Post[] }) { /* filtering, sorting */ }
```

Never move a secret or a private API call into code the browser receives. Keep the project's caching choices. If a page was fetched fresh on every visit, ask before making it static.

For `useSearchParams`, wrap only the small part that reads it in `<Suspense>`, with the content outside, or read the `searchParams` prop in the page.

For accordions, use `<details>`, or the library's option to keep closed panels in the HTML, such as `forceMount` in Radix with CSS to hide them.

## robots and sitemap

```ts
// app/robots.ts
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: '*', allow: '/' }, sitemap: 'https://acme.com/sitemap.xml' }
}
```

```ts
// app/sitemap.ts
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const posts = await getPosts()
  return [
    { url: 'https://acme.com' },
    ...posts.map((p) => ({ url: `https://acme.com/posts/${p.slug}`, lastModified: p.updatedAt })),
  ]
}
```

Use `lastModified` only with a real date, never `new Date()`. Leave private pages out of the sitemap.

`noindex` can come from four places: `robots` in a page's or layout's metadata, `headers()` in the Next.js config, the middleware or proxy file, and the host. Preview deployments should keep theirs.

## Missing pages

Call `notFound()` before any content is sent. Once streaming has started, the status is already 200.

## Structured data

Build it from the same data as the page, so the two can't drift apart:

```tsx
<script
  type="application/ld+json"
  dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c') }}
/>
```

The `replace` stops text from closing the script tag early. Useful types are `Article`, `Product`, `Organization`, `LocalBusiness` and `BreadcrumbList`, when they fit the page. Leave out any field you can't fill with a true value that is on the page. Don't add `FAQPage`: Google no longer shows FAQ rich results.
