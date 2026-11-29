# Submission

## Contents of this folder

| Item | Description |
|------|-------------|
| `src/`, `public/`, `tests/`, `package.json`, `package-lock.json`, `.env.example`, `.gitignore` | Source code, frontend, automated tests and configuration |
| `README.md` | Overview, features, how to review, and local setup |
| `ARCHITECTURE.md` | Design, access control, trade-offs and next steps |
| `AI_WORKFLOW.md` | How I used AI tools, what I changed, and how I verified the work |
| `SUBMISSION.md` | This file |
| `VIDEO_URL.txt` | Link to the walkthrough video |
| `screenshots/` | Document list, editor, share dialog, AI Assist preview, and bob's "Shared with me" view |

`node_modules/` and `.env` are not included. Run `npm install` and create `.env` from `.env.example`. See [README.md](README.md).

## Links

- **Live app:** https://ajaia-docs-27fz.onrender.com (free tier; the first load can take about 50 seconds)
- **Walkthrough video:** https://www.loom.com/share/58e7fc0963484c6eb40eef40d499107a

## How to test sharing

Authentication is mocked. Each new tab starts as **alice**, and you can switch with **"Log in as"**. The seeded users are **alice**, **bob** and **carol**, with no passwords. The demo document **"Product Launch Plan"** is owned by alice and shared with bob.

1. In one tab, as **alice**, open "Product Launch Plan" (or create a document, click **Share**, and choose **Bob**).
2. In a second tab, switch to **bob**. The document is under **"Shared with me"**. Bob can edit it (it autosaves) but cannot rename or share it.
3. Switch to **carol**. She cannot see the document.
4. Optional: select a paragraph and try **AI Assist**. The result is previewed and only applied when you choose Insert or Replace.

## Highlights and known limitations

- **Highlights:** autosave, sharing enforced on the server by a single access guard, server-side HTML sanitization, `.txt`/`.md` import, Markdown export, and the Gemini-powered AI Assist with preview and confirmation.
- **Known limitations:** mocked auth, no real-time co-editing, no view-only roles or unsharing, and no delete or version history. See the [README](README.md#known-limitations) and [ARCHITECTURE.md](ARCHITECTURE.md).
