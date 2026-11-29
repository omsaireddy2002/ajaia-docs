# AI Workflow Note

## Tools used
- **Claude (VS Code extension):** main coding assistant. I gave it scoped, step-by-step prompts: build the core app, add tests, add features, write docs.
- **Claude (chat):** planning the timebox, choosing the stack and scope cuts, and writing review/test prompts.
- **Claude in Chrome:** running end-to-end smoke tests against the live Render deployment.
- **Google Gemini API:** powers the in-app AI Assist feature.

## Where AI materially sped up my work
- Scaffolding the Express API, Mongoose models, access guard, and the plain-JS + Quill frontend.
- Writing Jest + Supertest tests with an in-memory MongoDB.
- UI polish (share modal, toasts, empty states, autosave, search).
- Drafting README, ARCHITECTURE and SUBMISSION docs.
- Live smoke testing (12 API checks + UI checks on the deployed site).

## What I changed, rejected, or corrected
- **Stack choice:** chose plain JS + Quill over Angular (my usual frontend) to avoid a build step in a 4-hour timebox.
- **Dependency versions:** Pinned sanitize-html 2.17.5 after 2.18 crashed under Node 18 (its parser dependency became ESM-only); pinned marked v12 up front for CommonJS compatibility.
- **Quill bug:** `getSemanticHTML()` in Quill 2.0.3 turns spaces into `&nbsp;`, so we save the editor's own HTML instead.
- **Export bug:** turndown converted every Quill bullet list into a numbered list (Quill stores bullets as `<ol data-list="bullet">`). Caught by testing real Quill HTML; fixed with a custom rule.
- **Error handling:** the global error handler hid the friendly AI error messages; changed it so 502/503/504 messages reach the user while unexpected errors stay generic.
- **Scope cut:** put role-based sharing on hold to protect the timebox.

## Debugging where AI output alone wasn't enough
- **Render deploy failed:** read the Render logs, found Atlas was blocking Render's IP; added the network rule. Render defaulted to Node 26, so I pinned Node 22 (NODE_VERSION in Render's settings plus a .node-version file in the repo).
- **Gemini "rejected request":** the generic error hid the real cause. Listed available models for my key and found a 404: `gemini-2.5-flash-lite` is retired for new accounts. Pinned `gemini-3.5-flash-lite` (not a "latest" alias, which can change silently) and added key-safe server logging.
- **Live bug:** testing the deployed site showed "Replace selection" merged a paragraph into the next list. Reproduced it, fixed it by applying the AI result as a Quill Delta, then re-verified 5 structure cases on the live site.

## How I verified correctness, UX, and reliability
- **7 automated tests** covering access control (403/200), persistence of edits, sanitization (scripts and event handlers stripped), import validation, Markdown export, and AI Assist (mocked Gemini: access, sanitized output, missing key).
- **End-to-end API checks** against the real Atlas database.
- **Manual testing** as alice, bob and carol in separate tabs.
- **Live smoke tests** on the Render deployment, including AI Assist and sharing rules.
- **Replace-selection fix:** first reproduced and verified with a 12-case headless-browser test against real Quill, then confirmed with 5 checks on the live site.
- Reviewed every AI-generated change before committing; nothing was pushed without running `npm test`.

## AI design decisions inside the product
- AI output is shown in a **preview first**; the document never changes until the user clicks Insert or Replace.
- Output is **sanitized server-side** with the same allow-list as documents.
- The API key stays **server-side**, is sent in a header, and is never logged.
- **Rate limit** (10 requests/min/user), 8,000-character input limit, 20-second timeout.
- If no key is configured, the AI button **hides** instead of breaking the app.
