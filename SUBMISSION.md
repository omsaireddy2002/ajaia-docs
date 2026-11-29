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
| `screenshots/` | Screenshots of the app |

`node_modules/` and `.env` are not included. Run `npm install` and create `.env` from `.env.example`. See [README.md](README.md).

## Links

- **Live app:** https://ajaia-docs-27fz.onrender.com (free tier; the first load can take about 50 seconds)
- **Walkthrough video:** [VIDEO_URL]

## How to test sharing

Authentication is mocked. Choose a user from **"Log in as"**. The seeded users are **alice**, **bob** and **carol**, with no passwords.

1. In one tab, log in as **alice**. Open or create a document, click **Share**, and choose **Bob**.
2. In a second tab, log in as **bob**. The document is under **"Shared with me"**, and bob can edit and save it but not rename or share it.
3. Log in as **carol**. She cannot see the document.
