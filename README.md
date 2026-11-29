# Ajaia Docs

A lightweight collaborative document editor inspired by Google Docs. Users can create and edit rich-text documents, import text and Markdown files, share documents with other users, and export to Markdown.

**Live URL:** https://ajaia-docs-27fz.onrender.com

**Walkthrough video:** https://www.loom.com/share/58e7fc0963484c6eb40eef40d499107a

> Hosted on Render's free tier. If the app has been idle, the first load can take about 50 seconds while the service wakes up.

## Features

- **Documents:** create, rename, edit, save and reopen
- **Rich text:** bold, italic, underline, headings (H1/H2), bulleted and numbered lists
- **Autosave:** saves 1.5 seconds after you stop typing, with a "Saving… / Saved / Unsaved changes" indicator. The Save button and Ctrl+S still work, and the browser warns before you leave with unsaved changes.
- **Quality of life:** live word count, a search box that filters documents by title or owner, and the last-opened document reopens after a reload
- **AI Writing Assistant (optional, Google Gemini):** summarize, improve writing, fix grammar and spelling, or generate an outline for the selected text (or the whole document). The result appears in a preview, and nothing changes until you choose **Insert below** or **Replace selection**. The AI controls are hidden when no API key is configured.
- **Import:** upload a `.txt` or `.md` file to create a new editable document
- **Sharing:** the owner shares a document by username. Shared users can view and edit content. Only the owner can rename or share.
- **Document list:** separate "My documents" and "Shared with me" sections, with the owner's name shown on shared documents
- **Export to Markdown:** download any document you can access as a `.md` file
- **Security:** all document HTML is sanitized on the server against an allow-list

## Supported upload types

| Type | Handling |
|------|----------|
| `.txt` | Each line becomes a paragraph. The text is HTML-escaped. |
| `.md`  | Converted to rich text (headings, bold, italic, lists, links). |

Maximum size is **1 MB**. Any other file type is rejected with a clear error.

## How to review sharing

Authentication is **mocked**: there are no passwords. Each new tab starts logged in as **alice**. Switch users with the **"Log in as"** dropdown in the top bar. Three users are seeded: **alice**, **bob** and **carol**.

A demo document, **"Product Launch Plan"**, is owned by alice and already shared with bob.

Each browser tab keeps its own login, so you can view two users side by side:

1. **Tab 1:** as **alice**, open "Product Launch Plan" under "My documents", or click **+ New document** and add some formatted text. It saves automatically.
2. Click **Share**, pick **Bob** from the list and click **Share**. The note under the title now reads "Shared with Bob".
3. **Tab 2:** open the same URL and log in as **bob**. The document appears under **"Shared with me"** with owner alice.
4. As bob, edit the text. It autosaves. The title field and **Share** button are disabled, because only the owner can rename or share.
5. Back as alice, reopen the document. Bob's changes are there.
6. Log in as **carol**. The document does not appear in her lists.
7. Click **Export .md** as either alice or bob to download the document as Markdown.

## Known limitations

- **Mocked authentication:** anyone can act as any seeded user. There are no passwords or sessions.
- **No real-time collaboration:** two people editing the same document at once do not see each other's changes live, and the last save wins.
- **Sharing:** shared users can always edit. There are no view-only roles, and access cannot be removed once shared.
- **No delete:** documents cannot be deleted from the UI.
- **No version history.**
- **Import:** `.docx` and PDF are not supported. Markdown export flattens nested lists.
- **AI Assist:**
  - It needs a Gemini API key.
  - Results depend on the model, so always check the preview.
  - Input is limited to 8,000 characters, with 10 requests per minute per user. The rate limit is held in memory and resets when the server restarts.
- **Free hosting:** the first load after the app has been idle can take about 50 seconds.

## Screenshots

See the [`screenshots/`](screenshots/) folder:

- document list
- editor
- share dialog
- AI Assist preview
- bob's "Shared with me" view

## Local setup

**Requirements:** Node.js 18 or newer (the live deploy runs on Node 22), and a MongoDB connection string (for example, MongoDB Atlas).

```bash
npm install
cp .env.example .env        # then set MONGO_URI in .env
npm start                   # http://localhost:3000
```

The three users are seeded automatically on startup. Re-running startup does not create duplicates.

**Tests:**

```bash
npm test
```

The tests use an in-memory MongoDB, so they need neither `.env` nor network access. The first run downloads a MongoDB binary.

### Environment variables

| Variable | Required | Description |
|----------|----------|-------------|
| `MONGO_URI` | Yes | MongoDB connection string |
| `PORT` | No | Defaults to `3000` (Render sets this automatically) |
| `GEMINI_API_KEY` | No | Enables the AI Writing Assistant. Without it, the AI controls are hidden. |
| `GEMINI_MODEL` | No | Gemini model name. Defaults to `gemini-3.5-flash-lite`. |

## Tech stack

- **Backend:** Node.js, Express 4, MongoDB with Mongoose 8
- **Frontend:** plain HTML, CSS and JavaScript, with the Quill 2 editor loaded from a CDN (no build step)
- **Libraries:** `multer` (uploads), `marked` (Markdown to HTML), `sanitize-html` (HTML sanitization), `turndown` (HTML to Markdown)
- **AI:** Google Gemini REST API, called with plain `fetch` (no SDK)
- **Tests:** Jest, Supertest, mongodb-memory-server
- **Hosting:** a single Render web service and MongoDB Atlas

See [ARCHITECTURE.md](ARCHITECTURE.md) for the design and trade-offs.
