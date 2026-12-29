# Bundled runtime dependencies & fonts

These browser assets are bundled locally so the extension requires no runtime CDN or separate vendor build step. Include this directory in extension release archives. Application TypeScript is compiled separately with `npm run build`.

## Markdown runtime

Copied verbatim from the exact npm versions pinned in `package.json` and `package-lock.json`:

| File | npm source | License |
| --- | --- | --- |
| `marked.js` | `marked@18.0.13/lib/marked.esm.js` | `marked.LICENSE` |
| `dompurify.js` | `dompurify@3.4.15/dist/purify.es.mjs` | `dompurify.LICENSE` |

The adjacent `.d.ts` files are local development declarations that reuse the types from the pinned npm packages; they are not runtime dependencies.

## Bundled fonts

| File | Source | License |
| --- | --- | --- |
| `fonts/Geist-Variable.woff2` | Vercel Geist Sans variable font | `fonts/GEIST_LICENSE.txt` |
| `fonts/GeistMono-Variable.woff2` | Vercel Geist Mono variable font | `fonts/GEIST_LICENSE.txt` |

When updating dependencies, copy these two modules and their corresponding package-root `LICENSE` files again, then run the test suite and browser layout checks.

The renderer sanitizes Markdown HTML before inserting it into the extension, following the [Marked security guidance](https://marked.js.org/). Its allowlist excludes active HTML, arbitrary data attributes, and embedded remote resources.
