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
