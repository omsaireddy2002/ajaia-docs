const path = require('path');
const express = require('express');
const mongoose = require('mongoose');
const multer = require('multer');
const { marked } = require('marked');
const sanitizeHtml = require('sanitize-html');
const TurndownService = require('turndown');
const { createAiRouter } = require('./ai');

// ---------- Models ----------

const userSchema = new mongoose.Schema({
  username: { type: String, required: true, unique: true, lowercase: true, trim: true },
  name: { type: String, required: true },
});
const User = mongoose.models.User || mongoose.model('User', userSchema);

const documentSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 200 },
    content: { type: String, default: '' }, // HTML from Quill
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    sharedWith: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  },
  { timestamps: true }
);
const Document = mongoose.models.Document || mongoose.model('Document', documentSchema);

const SEED_USERS = [
  { username: 'alice', name: 'Alice' },
  { username: 'bob', name: 'Bob' },
  { username: 'carol', name: 'Carol' },
];

async function seedUsers() {
  await Promise.all(
    SEED_USERS.map((u) =>
      User.updateOne({ username: u.username }, { $set: u }, { upsert: true })
    )
  );
}

// ---------- Helpers ----------

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const idOf = (ref) => String(ref && ref._id ? ref._id : ref);

function isOwner(doc, user) {
  return idOf(doc.owner) === String(user._id);
}

// Single access guard: owner or a user the doc is shared with.
function canAccess(doc, user) {
  return isOwner(doc, user) || doc.sharedWith.some((u) => idOf(u) === String(user._id));
}

function validateTitle(title) {
  if (typeof title !== 'string' || !title.trim()) {
    throw new HttpError(400, 'Title must be a non-empty string.');
  }
  if (title.trim().length > 200) {
    throw new HttpError(400, 'Title must be at most 200 characters.');
  }
  return title.trim();
}

function escapeHtml(s) {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Allow-list matching what the editor produces (plus common Markdown output).
// Everything else (scripts, event handlers, styles, iframes, javascript: URLs) is stripped.
const SANITIZE_OPTIONS = {
  allowedTags: [
    'p', 'br', 'strong', 'b', 'em', 'i', 'u', 's', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
    'ul', 'ol', 'li', 'blockquote', 'pre', 'code', 'a', 'hr',
  ],
  allowedAttributes: { a: ['href'], li: ['data-list'] },
  allowedSchemes: ['http', 'https', 'mailto'],
};

function sanitizeContent(html) {
  return sanitizeHtml(html, SANITIZE_OPTIONS);
}

// ---------- HTML -> Markdown (export) ----------

const turndown = new TurndownService({ headingStyle: 'atx', bulletListMarker: '-', emDelimiter: '*' });

// Quill 2 renders every list as <ol> and marks each item with data-list="bullet" | "ordered",
// so the list type must come from the <li>, not the parent element.
turndown.addRule('quillListItem', {
  filter: (node) => node.nodeName === 'LI' && !!node.getAttribute('data-list'),
  replacement: (content, node) => {
    let prefix = '- ';
    if (node.getAttribute('data-list') === 'ordered') {
      let n = 1;
      for (let s = node.previousElementSibling; s && s.getAttribute('data-list') === 'ordered'; s = s.previousElementSibling) n++;
      prefix = `${n}. `;
    }
    const body = content.replace(/^\n+/, '').replace(/\n+$/, '').replace(/\n/g, '\n   ');
    return prefix + body + (node.nextSibling ? '\n' : '');
  },
});

// Markdown has no underline syntax. Keep the text and drop the formatting
// rather than emitting raw <u> HTML, so the export stays plain Markdown.
turndown.addRule('underline', { filter: ['u'], replacement: (content) => content });

function exportFilename(title) {
  const clean = title
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '') // characters invalid in file names
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 100);
  return `${clean || 'document'}.md`;
}

function txtToHtml(text) {
  return text
    .split(/\r?\n/)
    .map((line) => (line.trim() ? `<p>${escapeHtml(line)}</p>` : '<p><br></p>'))
    .join('');
}

const asyncH = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// Mocked auth: resolve user from x-user-id header.
const requireUser = asyncH(async (req, res, next) => {
  const id = req.header('x-user-id');
  if (!id || !mongoose.isValidObjectId(id)) {
    throw new HttpError(401, 'Not logged in. Choose a user from "Log in as".');
  }
  const user = await User.findById(id);
  if (!user) throw new HttpError(401, 'Unknown user.');
  req.user = user;
  next();
});

// Loads a document and enforces canAccess. 404 for invalid/missing ids, 403 without access.
async function findAccessibleDoc(id, user) {
  if (!mongoose.isValidObjectId(id)) throw new HttpError(404, 'Document not found.');
  const doc = await Document.findById(id)
    .populate('owner', 'username name')
    .populate('sharedWith', 'username name');
  if (!doc) throw new HttpError(404, 'Document not found.');
  if (!canAccess(doc, user)) throw new HttpError(403, 'You do not have access to this document.');
  return doc;
}

// Loads :id doc and enforces access. Sets req.doc.
const loadDoc = asyncH(async (req, res, next) => {
  req.doc = await findAccessibleDoc(req.params.id, req.user);
  next();
});

const requireOwner = (req, res, next) => {
  if (!isOwner(req.doc, req.user)) {
    return next(new HttpError(403, 'Only the owner can do this.'));
  }
  next();
};

function serializeDoc(doc, user) {
  return {
    id: doc._id,
    title: doc.title,
    content: doc.content,
    owner: { id: doc.owner._id, username: doc.owner.username, name: doc.owner.name },
    sharedWith: doc.sharedWith.map((u) => ({ id: u._id, username: u.username, name: u.name })),
    isOwner: isOwner(doc, user),
    updatedAt: doc.updatedAt,
    createdAt: doc.createdAt,
  };
}

function summarize(doc) {
  return {
    id: doc._id,
    title: doc.title,
    owner: { id: doc.owner._id, username: doc.owner.username, name: doc.owner.name },
    updatedAt: doc.updatedAt,
  };
}

const MAX_UPLOAD = 1024 * 1024; // 1 MB
const ALLOWED_EXT = ['.txt', '.md'];
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD, files: 1 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!ALLOWED_EXT.includes(ext)) {
      return cb(new HttpError(400, 'Unsupported file type. Only .txt and .md files are allowed.'));
    }
    cb(null, true);
  },
});

// ---------- App ----------

const app = express();
app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname, '..', 'public')));

app.get('/api/health', (req, res) => res.json({ ok: true }));

app.get(
  '/api/users',
  asyncH(async (req, res) => {
    const users = await User.find().sort({ username: 1 });
    res.json(users.map((u) => ({ id: u._id, username: u.username, name: u.name })));
  })
);

const api = express.Router();
api.use(requireUser);

api.get(
  '/',
  asyncH(async (req, res) => {
    const [owned, shared] = await Promise.all([
      Document.find({ owner: req.user._id }).populate('owner', 'username name').sort({ updatedAt: -1 }),
      Document.find({ sharedWith: req.user._id }).populate('owner', 'username name').sort({ updatedAt: -1 }),
    ]);
    res.json({ owned: owned.map(summarize), shared: shared.map(summarize) });
  })
);

api.post(
  '/',
  asyncH(async (req, res) => {
    const title = validateTitle(req.body.title === undefined ? 'Untitled document' : req.body.title);
    const content = typeof req.body.content === 'string' ? sanitizeContent(req.body.content) : '';
    const doc = await Document.create({ title, content, owner: req.user._id });
    await doc.populate('owner', 'username name');
    res.status(201).json(serializeDoc(doc, req.user));
  })
);

// Must come before /:id routes.
api.post(
  '/import',
  (req, res, next) =>
    upload.single('file')(req, res, (err) => {
      if (err && err.code === 'LIMIT_FILE_SIZE') return next(new HttpError(400, 'File too large. Max size is 1 MB.'));
      if (err instanceof multer.MulterError) return next(new HttpError(400, err.message));
      next(err);
    }),
  asyncH(async (req, res) => {
    if (!req.file) throw new HttpError(400, 'No file uploaded. Use form field "file".');
    const ext = path.extname(req.file.originalname).toLowerCase();
    const text = req.file.buffer.toString('utf8');
    const content = sanitizeContent(ext === '.md' ? marked.parse(text) : txtToHtml(text));
    const baseTitle = path.basename(req.file.originalname, ext).trim() || 'Imported document';
    const title = validateTitle(baseTitle.slice(0, 200));
    const doc = await Document.create({ title, content, owner: req.user._id });
    await doc.populate('owner', 'username name');
    res.status(201).json(serializeDoc(doc, req.user));
  })
);

api.get('/:id', loadDoc, (req, res) => res.json(serializeDoc(req.doc, req.user)));

// Export is read-only, so owners and shared users can both use it (loadDoc enforces canAccess).
api.get('/:id/export.md', loadDoc, (req, res) => {
  const markdown = turndown.turndown(req.doc.content || '');
  res.attachment(exportFilename(req.doc.title)); // sets Content-Disposition (handles non-ASCII titles)
  res.type('text/markdown; charset=utf-8');
  res.send(`${markdown}\n`);
});

api.patch(
  '/:id',
  loadDoc,
  asyncH(async (req, res) => {
    const { title, content } = req.body;
    if (title === undefined && content === undefined) {
      throw new HttpError(400, 'Nothing to update. Provide title and/or content.');
    }
    if (title !== undefined) {
      if (!isOwner(req.doc, req.user)) throw new HttpError(403, 'Only the owner can rename this document.');
      req.doc.title = validateTitle(title);
    }
    if (content !== undefined) {
      if (typeof content !== 'string') throw new HttpError(400, 'Content must be a string.');
      req.doc.content = sanitizeContent(content);
    }
    await req.doc.save();
    res.json(serializeDoc(req.doc, req.user));
  })
);

api.post(
  '/:id/share',
  loadDoc,
  requireOwner,
  asyncH(async (req, res) => {
    const username = typeof req.body.username === 'string' ? req.body.username.trim().toLowerCase() : '';
    if (!username) throw new HttpError(400, 'Username is required.');
    const target = await User.findOne({ username });
    if (!target) throw new HttpError(404, `User "${username}" not found.`);
    if (isOwner(req.doc, target)) throw new HttpError(400, 'You already own this document.');
    if (req.doc.sharedWith.some((u) => idOf(u) === String(target._id))) {
      throw new HttpError(400, `Already shared with ${username}.`);
    }
    req.doc.sharedWith.push(target._id);
    await req.doc.save();
    await req.doc.populate('sharedWith', 'username name');
    res.json(serializeDoc(req.doc, req.user));
  })
);

app.use('/api/documents', api);
app.use('/api/ai', createAiRouter({ requireUser, findAccessibleDoc, sanitizeContent, HttpError, asyncH }));

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

// Central error handler
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON body.' });
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Request body too large.' });
  if (err instanceof mongoose.Error.ValidationError) {
    return res.status(400).json({ error: Object.values(err.errors).map((e) => e.message).join(' ') });
  }
  const status = err.status || 500;
  // Deliberate HttpErrors (incl. 502/503/504 from the AI service) carry user-safe messages;
  // anything unexpected is logged and hidden behind a generic message.
  if (err instanceof HttpError) return res.status(status).json({ error: err.message });
  if (status >= 500) console.error(err);
  res.status(status).json({ error: status >= 500 ? 'Internal server error.' : err.message });
});

module.exports = { app, User, Document, seedUsers, canAccess, isOwner };
