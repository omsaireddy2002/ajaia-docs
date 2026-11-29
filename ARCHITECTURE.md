# Architecture

## Stack and why

| Choice | Reason |
|--------|--------|
| **Express + MongoDB (Mongoose)** | Matches my strengths, so time went into features, not setup. Documents are naturally stored as one record each. |
| **Plain HTML/JS + Quill 2 (CDN)** | A capable rich-text editor with no frontend build step, which kept the timebox focused on behavior. |
| **One Render web service + MongoDB Atlas** | Express serves both the API and the static frontend, so there is a single deploy and no CORS setup. |

**Code layout:**

- `src/app.js`: models, access guards, routes and the error handler. It exports the app without starting a server, so tests can use it directly.
- `src/server.js`: connects to MongoDB, seeds the users and starts listening.
- `public/`: the frontend.

## Data model

```
User      { username (unique, lowercase), name }
Document  { title (1–200 chars), content (sanitized HTML),
            owner → User, sharedWith → [User], createdAt, updatedAt }
```

Content is stored as HTML, because that is the format Quill produces and loads back.

## API

All `/api/documents` routes require the `x-user-id` header (mocked auth).

| Method & path | Who | Purpose |
|---------------|-----|---------|
| `GET /api/users` | anyone | List users for the "Log in as" dropdown |
| `GET /api/documents` | logged in | `{ owned, shared }` lists |
| `POST /api/documents` | logged in | Create a document |
| `POST /api/documents/import` | logged in | Upload `.txt` / `.md` (field `file`, max 1 MB) |
| `GET /api/documents/:id` | owner, shared | Read; includes an `isOwner` flag |
| `PATCH /api/documents/:id` | owner, shared | `content`: owner or shared users; `title`: owner only |
| `POST /api/documents/:id/share` | owner | Share by `{ username }` |
| `GET /api/documents/:id/export.md` | owner, shared | Download as Markdown |
| `GET /api/ai/status` | anyone | `{ enabled }`: whether an AI key is configured |
| `POST /api/ai/assist` | owner, shared | `{ documentId, action, text }`. The action is `summarize`, `improve`, `fix` or `outline`; returns `{ html }`. |

Errors are always JSON, as `{ error: "..." }`:

- **400:** validation failed
- **401:** no user selected
- **403:** no access
- **404:** missing document or invalid id

A single central error handler produces these responses, and the frontend shows every error in an error bar.

## Access control

Every document route goes through one guard:

- **`canAccess(doc, user)`:** true if the user is the owner or is in `sharedWith`.
- **`isOwner(doc, user)`:** used for actions only the owner can take.

The `loadDoc` middleware handles each `:id` route the same way: it validates the id, loads the document, then checks `canAccess` and returns 404 or 403 when they fail. Owner-only actions (rename, share) additionally check `isOwner`. Keeping the rule in one place means a new route cannot accidentally skip it.

## Security

- **HTML sanitization:** all content is sanitized on the server with a `sanitize-html` allow-list on create, edit and import. Only the tags the editor produces are kept (paragraphs, headings, bold, italic, underline, lists, links). Scripts, event handlers, inline styles, images and iframes are removed, and links may only use `http`, `https` or `mailto`.
- **Imported `.txt` files:** the text is HTML-escaped before it is stored.
- **Uploads:** checked by file extension and size on both the client and the server.
- **Library versions:**
  - `sanitize-html` is pinned to 2.17.5. Version 2.18 depends on an ESM-only parser that Node 18 and Jest cannot load.
  - `npm audit` reports a moderate advisory for this version. It concerns tags and attributes the allow-list already removes.

## AI Writing Assistant

`src/ai.js` calls the Gemini `generateContent` REST endpoint with plain `fetch`.

- **Access:** the route uses the same `findAccessibleDoc`/`canAccess` guard as the document routes.
- **Missing key:** returns 503, and `/api/ai/status` tells the UI to hide its AI controls.
- **API key:** read from `GEMINI_API_KEY` and sent in a request header, never in the URL. It is never logged or returned to the browser.
- **Limits:**
  - maximum 8,000 characters of input
  - 20-second timeout
  - 10 requests per minute per user (in memory, so the count resets when the server restarts)
- **Output:** the model is asked for HTML using only basic tags, and the reply then goes through the same `sanitize-html` allow-list as documents.
- **Prompt safety:** the prompt tells the model to treat document text as content, not as instructions.
- **Confirmation:** the user sees a preview and must choose Insert or Replace before anything changes in the document.

## Verification

- **Automated tests** using Jest, Supertest and an in-memory MongoDB:
  - a user without access gets 403
  - after sharing, the shared user can read and edit
  - a shared user cannot rename or re-share
  - malicious HTML is stripped while formatting survives
  - export works for the owner and shared users, and returns 403 for others
  - an unsupported upload type returns 400
  - AI assist returns 403 without access, sanitized HTML on success, and 503 without a key (the Gemini call is mocked)

  That makes 7 automated tests in total. They check the saved data, not only the status codes.
- **12-check live smoke test** against the deployed app on Atlas, plus manual testing with alice and bob in two browser tabs.
- **Browser checks in headless Chrome:**
  - autosave, search, reopening the last document after a reload, and the AI preview flow
  - a 12-case test of how AI results are applied, covering replace and insert next to lists, headings and partial selections
  - live UI checks of AI Assist on the deployed site

## Intentionally deprioritized

- **Real authentication:** a dropdown and header are enough to demonstrate ownership and sharing rules.
- **Deleting documents**
- **Real-time collaboration:** edits autosave, but there is no live sync between users, and the last save wins.
- **Role-based sharing** (viewer vs editor) and removing access
- **Version history**
- **`.docx` import**
- **Nested lists in Markdown export:** they are flattened.

## Status

**Working:**

- every feature listed in the README
- access rules enforced on the server
- server-side sanitization
- tests passing
- deployed on Render

**Incomplete or limited:**

- no conflict handling when two users edit at the same time
- no unshare and no view-only role
- mocked auth only
- nested lists export flat
- the AI rate limit is held in memory, per server instance, and resets on restart

## Next, with 2–4 more hours

1. **Unshare and delete** (owner only), using the same guards.
2. **Conflict detection:** reject a save when the document changed since it was loaded (compare `updatedAt`) and prompt the user to reload. This is a cheap step toward safe concurrent editing.
3. **Role-based sharing** (viewer or editor).
4. **Real auth** with sessions or JWT, replacing the `x-user-id` header.
5. **Simple version history:** store a snapshot on each save, with a restore option.
