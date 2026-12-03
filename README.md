# SiteMaker

Upload a resume and generate a personal website you can preview, edit, and download.

## Setup

1. Install dependencies:

```bash
yarn install
```

2. Link the Vercel project and pull environment variables:

```bash
npx vercel link --yes --project sitemaker
npx vercel env pull .env.local
```

3. Set `XAI_API_KEY` in Vercel (Production, Preview, and Development). Create a key at [console.x.ai](https://console.x.ai/team/default/api-keys).

```bash
npx vercel env add XAI_API_KEY --environment production,preview,development --sensitive
```

Optional: `XAI_MODEL` (defaults to `grok-4.20-non-reasoning`, a cheap non-reasoning model).

4. Run locally:

```bash
yarn dev
```

Open [http://localhost:3000](http://localhost:3000), upload a PDF/DOCX/image resume, then preview the generated site.

## Parsing

Resumes are read on the server (PDF, DOCX, TXT, JSON, XML, PNG/JPEG/WebP) and converted into a profile with the Grok API. The API key stays server-side. Files are not stored.
