const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { app, User, Document, seedUsers } = require('../src/app');

jest.setTimeout(60000);

let mongo;
const ids = {};

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  await seedUsers();
  for (const u of await User.find()) ids[u.username] = String(u._id);
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

beforeEach(async () => {
  await Document.deleteMany({});
});

const as = (username) => ({ 'x-user-id': ids[username] });

async function createDoc(owner, title = 'Plan') {
  const res = await request(app).post('/api/documents').set(as(owner)).send({ title }).expect(201);
  return res.body.id;
}

describe('document sharing access control', () => {
  test('a non-owner cannot read a document that is not shared with them', async () => {
    const id = await createDoc('alice');

    const res = await request(app).get(`/api/documents/${id}`).set(as('bob'));

    expect(res.status).toBe(403);
    expect(res.body.error).toMatch(/access/i);
  });

  test('after the owner shares with bob, bob can read and edit content', async () => {
    const id = await createDoc('alice');

    await request(app)
      .post(`/api/documents/${id}/share`)
      .set(as('alice'))
      .send({ username: 'bob' })
      .expect(200);

    const read = await request(app).get(`/api/documents/${id}`).set(as('bob'));
    expect(read.status).toBe(200);
    expect(read.body.isOwner).toBe(false);

    const edit = await request(app)
      .patch(`/api/documents/${id}`)
      .set(as('bob'))
      .send({ content: '<p>Edited by bob</p>' });
    expect(edit.status).toBe(200);

    // Persisted and visible to the owner.
    const ownerView = await request(app).get(`/api/documents/${id}`).set(as('alice')).expect(200);
    expect(ownerView.body.content).toBe('<p>Edited by bob</p>');

    // Appears in bob's "Shared with me" list.
    const list = await request(app).get('/api/documents').set(as('bob')).expect(200);
    expect(list.body.owned).toHaveLength(0);
    expect(list.body.shared.map((d) => d.id)).toContain(id);
  });

  test('a shared user cannot rename or re-share the document', async () => {
    const id = await createDoc('alice', 'Original title');
    await request(app)
      .post(`/api/documents/${id}/share`)
      .set(as('alice'))
      .send({ username: 'bob' })
      .expect(200);

    const rename = await request(app).patch(`/api/documents/${id}`).set(as('bob')).send({ title: 'Hijacked' });
    expect(rename.status).toBe(403);

    const reshare = await request(app)
      .post(`/api/documents/${id}/share`)
      .set(as('bob'))
      .send({ username: 'carol' });
    expect(reshare.status).toBe(403);

    const doc = await Document.findById(id);
    expect(doc.title).toBe('Original title');
    expect(doc.sharedWith.map(String)).toEqual([ids.bob]);
  });

  test('saved content is sanitized server-side but keeps editor formatting', async () => {
    const id = await createDoc('alice');
    const malicious =
      '<h1>Title</h1><p><strong>bold</strong> <em>it</em> <u>u</u></p>' +
      '<ol><li data-list="bullet">item</li></ol>' +
      '<script>alert(1)</script><img src=x onerror="alert(2)">' +
      '<p onclick="alert(3)">click</p><a href="javascript:alert(4)">bad link</a>';

    const res = await request(app).patch(`/api/documents/${id}`).set(as('alice')).send({ content: malicious });
    expect(res.status).toBe(200);

    const saved = (await Document.findById(id)).content;
    expect(saved).not.toMatch(/<script|onerror|onclick|javascript:|<img/i);
    expect(saved).toContain('<h1>Title</h1>');
    expect(saved).toContain('<strong>bold</strong>');
    expect(saved).toContain('<li data-list="bullet">item</li>');
  });

  test('owner and shared user can export to Markdown; others get 403', async () => {
    const id = await createDoc('alice', 'Q3: Plan/Draft?');
    const html =
      '<h1>Roadmap</h1><p><strong>bold</strong> <em>it</em> <u>under</u> <a href="https://example.com">link</a></p>' +
      '<ol><li data-list="bullet">apple</li><li data-list="bullet">pear</li></ol>' +
      '<ol><li data-list="ordered">first</li><li data-list="ordered">second</li></ol>';
    await request(app).patch(`/api/documents/${id}`).set(as('alice')).send({ content: html }).expect(200);
    await request(app).post(`/api/documents/${id}/share`).set(as('alice')).send({ username: 'bob' }).expect(200);

    for (const user of ['alice', 'bob']) {
      const res = await request(app).get(`/api/documents/${id}/export.md`).set(as(user));
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toMatch(/^text\/markdown/);
      expect(res.headers['content-disposition']).toMatch(/attachment; filename="Q3 PlanDraft\.md"/);
      expect(res.text).toContain('# Roadmap');
      expect(res.text).toContain('**bold** *it* under [link](https://example.com)');
      expect(res.text).toContain('- apple\n- pear');
      expect(res.text).toContain('1. first\n2. second');
    }

    const denied = await request(app).get(`/api/documents/${id}/export.md`).set(as('carol'));
    expect(denied.status).toBe(403);
  });

  test('AI assist: 403 without access, sanitized HTML on success, 503 without a key', async () => {
    const originalKey = process.env.GEMINI_API_KEY;
    // Mock the Gemini HTTP call; no real network. The response includes a <script> that must be stripped.
    const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: '```html\n<ul><li>Point one</li></ul><script>alert(1)</script><p onclick="x()">Done</p>\n```' }] } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    try {
      process.env.GEMINI_API_KEY = 'test-key-not-real';
      const id = await createDoc('alice', 'Launch plan');
      const body = { documentId: id, action: 'summarize', text: 'We launch in May. Marketing starts in April.' };

      const denied = await request(app).post('/api/ai/assist').set(as('carol')).send(body);
      expect(denied.status).toBe(403);
      expect(fetchMock).not.toHaveBeenCalled();

      const ok = await request(app).post('/api/ai/assist').set(as('alice')).send(body);
      expect(ok.status).toBe(200);
      expect(ok.body.html).toBe('<ul><li>Point one</li></ul><p>Done</p>');
      expect(ok.body.html).not.toMatch(/script|onclick|```/);
      // The key is sent in a header, never in the URL.
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toMatch(/generativelanguage\.googleapis\.com\/.*:generateContent$/);
      expect(url).not.toContain('test-key-not-real');
      expect(init.headers['x-goog-api-key']).toBe('test-key-not-real');

      delete process.env.GEMINI_API_KEY;
      const noKey = await request(app).post('/api/ai/assist').set(as('alice')).send(body);
      expect(noKey.status).toBe(503);
      expect(noKey.body.error).toMatch(/not configured/i);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      fetchMock.mockRestore();
      if (originalKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = originalKey;
    }
  });

  test('importing an unsupported file type returns 400', async () => {
    const res = await request(app)
      .post('/api/documents/import')
      .set(as('alice'))
      .attach('file', Buffer.from('%PDF-1.4 fake'), 'report.pdf');

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/unsupported file type/i);
    expect(await Document.countDocuments()).toBe(0);
  });
});
