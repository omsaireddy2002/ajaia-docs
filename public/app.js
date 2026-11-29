(() => {
  const $ = (id) => document.getElementById(id);
  const els = {
    userSelect: $('userSelect'),
    userAvatar: $('userAvatar'),
    title: $('title'),
    docHint: $('docHint'),
    saveStatus: $('saveStatus'),
    saveBtn: $('saveBtn'),
    shareBtn: $('shareBtn'),
    exportBtn: $('exportBtn'),
    docSearch: $('docSearch'),
    newBtn: $('newBtn'),
    importInput: $('importInput'),
    dropzone: $('dropzone'),
    ownedList: $('ownedList'),
    sharedList: $('sharedList'),
    emptyState: $('emptyState'),
    emptyText: $('emptyText'),
    welcomeNewBtn: $('welcomeNewBtn'),
    welcomeImportBtn: $('welcomeImportBtn'),
    editorWrap: $('editorWrap'),
    wordCount: $('wordCount'),
    shareDialog: $('shareDialog'),
    shareForm: $('shareForm'),
    shareClose: $('shareClose'),
    collabList: $('collabList'),
    shareUser: $('shareUser'),
    shareSubmit: $('shareSubmit'),
    shareMsg: $('shareMsg'),
    toasts: $('toasts'),
    aiWrap: $('aiWrap'),
    aiBtn: $('aiBtn'),
    aiMenu: $('aiMenu'),
    aiDialog: $('aiDialog'),
    aiTitle: $('aiTitle'),
    aiClose: $('aiClose'),
    aiScope: $('aiScope'),
    aiLoading: $('aiLoading'),
    aiError: $('aiError'),
    aiPreview: $('aiPreview'),
    aiDiscard: $('aiDiscard'),
    aiReplace: $('aiReplace'),
    aiInsert: $('aiInsert'),
  };

  const MAX_UPLOAD = 1024 * 1024;
  const ALLOWED_EXT = ['.txt', '.md'];
  const AUTOSAVE_DELAY = 1500;
  const DEFAULT_USERNAME = 'alice';

  const state = {
    userId: storageGet('userId') || '',
    users: [],
    doc: null,
    dirty: false,
    loading: false, // suppress change events while loading content
    editVersion: 0, // bumps on every edit, so a save knows whether newer edits arrived meanwhile
    savePromise: null,
    pendingSave: false,
    autosaveTimer: null,
    autosaveFailed: false,
    filter: '',
    lists: { owned: [], shared: [] },
    // The list endpoint doesn't include collaborators, so remember share counts
    // for owned docs (filled from opened/saved docs and a one-time detail fetch).
    shareCounts: new Map(),
    aiEnabled: false,
    lastRange: null, // last non-empty editor selection (kept when focus moves to the AI menu)
    ai: null, // { range, html, controller } for the open AI dialog
  };

  // sessionStorage can throw (private mode, blocked storage); the app must still work.
  function storageGet(key) { try { return sessionStorage.getItem(key); } catch { return null; } }
  function storageSet(key, value) { try { sessionStorage.setItem(key, value); } catch { /* ignore */ } }
  function storageRemove(key) { try { sessionStorage.removeItem(key); } catch { /* ignore */ } }
  const lastDocKey = () => `lastDoc:${state.userId}`;

  const quill = new Quill('#editor', {
    theme: 'snow',
    placeholder: 'Start writing…',
    modules: {
      toolbar: [
        [{ header: 1 }, { header: 2 }],
        ['bold', 'italic', 'underline'],
        [{ list: 'ordered' }, { list: 'bullet' }],
        ['clean'],
      ],
    },
  });
  // Give Quill's icon-only toolbar buttons accessible names.
  const TOOL_LABELS = {
    'ql-header[value="1"]': 'Heading 1', 'ql-header[value="2"]': 'Heading 2',
    'ql-bold': 'Bold (Ctrl+B)', 'ql-italic': 'Italic (Ctrl+I)', 'ql-underline': 'Underline (Ctrl+U)',
    'ql-list[value="ordered"]': 'Numbered list', 'ql-list[value="bullet"]': 'Bulleted list', 'ql-clean': 'Clear formatting',
  };
  for (const [sel, label] of Object.entries(TOOL_LABELS)) {
    const [cls, attr] = sel.split('[');
    const btn = document.querySelector(`.ql-toolbar button.${cls}${attr ? '[' + attr : ''}`);
    if (btn) { btn.setAttribute('aria-label', label); btn.title = label; }
  }

  // ---------- helpers ----------

  function toast(message, type = 'success') {
    const t = document.createElement('div');
    t.className = `toast${type === 'error' ? ' toast-error' : ''}`;
    t.setAttribute('role', type === 'error' ? 'alert' : 'status');
    const text = document.createElement('span');
    text.textContent = message;
    const close = document.createElement('button');
    close.type = 'button';
    close.setAttribute('aria-label', 'Dismiss');
    close.textContent = '×';
    t.append(text, close);
    els.toasts.appendChild(t);
    requestAnimationFrame(() => t.classList.add('show'));
    const remove = () => { t.classList.remove('show'); setTimeout(() => t.remove(), 200); };
    close.onclick = remove;
    setTimeout(remove, type === 'error' ? 6000 : 2600);
  }
  const showError = (msg) => toast(msg, 'error');

  async function api(path, opts = {}) {
    const headers = { ...(opts.headers || {}) };
    if (state.userId) headers['x-user-id'] = state.userId;
    if (opts.body && !(opts.body instanceof FormData)) {
      headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(opts.body);
    }
    let res;
    try {
      res = await fetch(path, { ...opts, headers });
    } catch {
      throw new Error('Network error. Is the server running?');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || `Request failed (${res.status})`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function relativeTime(iso) {
    const diff = (Date.now() - new Date(iso).getTime()) / 1000;
    if (diff < 45) return 'just now';
    if (diff < 3600) return `${Math.round(diff / 60)} min ago`;
    if (diff < 86400) return `${Math.round(diff / 3600)} h ago`;
    if (diff < 7 * 86400) { const d = Math.round(diff / 86400); return `${d} day${d === 1 ? '' : 's'} ago`; }
    return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  }

  function initials(name) {
    return (name || '?').split(/\s+/).filter(Boolean).map((p) => p[0]).join('').slice(0, 2).toUpperCase();
  }
  function avatarColor(key) {
    let h = 0;
    for (const ch of key || '') h = (h * 31 + ch.charCodeAt(0)) % 360;
    return `hsl(${h} 55% 45%)`;
  }
  function makeAvatar(user, small) {
    const a = document.createElement('span');
    a.className = `avatar${small ? ' avatar-sm' : ''}`;
    a.textContent = initials(user.name);
    a.style.background = avatarColor(user.username);
    a.setAttribute('aria-hidden', 'true');
    return a;
  }
  const currentUser = () => state.users.find((u) => u.id === state.userId);

  function setStatus(kind) {
    const map = { saved: 'Saved', saving: 'Saving…', dirty: 'Unsaved changes' };
    els.saveStatus.textContent = map[kind] || '';
    els.saveStatus.className = `save-status${kind ? ' is-' + kind : ''}`;
  }

  function setDirty(dirty) {
    state.dirty = dirty;
    if (!state.doc) { setStatus(''); els.saveBtn.disabled = true; return; }
    setStatus(state.savePromise ? 'saving' : dirty ? 'dirty' : 'saved');
    els.saveBtn.disabled = !dirty || !!state.savePromise;
  }

  function updateWordCount() {
    const text = quill.getText().trim();
    const n = text ? text.split(/\s+/).length : 0;
    els.wordCount.textContent = `${n.toLocaleString()} word${n === 1 ? '' : 's'}`;
  }

  window.addEventListener('beforeunload', (e) => {
    if (state.dirty || state.savePromise) { e.preventDefault(); e.returnValue = ''; }
  });

  // ---------- saving (manual + autosave) ----------

  function markEdited() {
    state.editVersion++;
    setDirty(true);
    scheduleAutosave();
  }

  function scheduleAutosave() {
    clearTimeout(state.autosaveTimer);
    state.autosaveTimer = setTimeout(() => save({ auto: true }), AUTOSAVE_DELAY);
  }

  // Only one save runs at a time; a save requested meanwhile runs right after.
  function save(opts = {}) {
    clearTimeout(state.autosaveTimer);
    if (state.savePromise) {
      state.pendingSave = true;
      return state.savePromise;
    }
    state.savePromise = doSave(opts).finally(() => {
      state.savePromise = null;
      setDirty(state.dirty);
      if (state.pendingSave) {
        state.pendingSave = false;
        if (state.dirty) save({ auto: true });
      }
    });
    return state.savePromise;
  }

  async function doSave({ auto = false } = {}) {
    if (!state.doc || !state.dirty) return;
    const doc = state.doc;
    const version = state.editVersion;
    const body = { content: quill.root.innerHTML };
    if (doc.isOwner) {
      const title = els.title.value.trim();
      if (!title) {
        if (!auto) { showError('Title cannot be empty.'); els.title.focus(); }
        return; // keep "Unsaved changes" until a title is entered
      }
      if (title !== doc.title) body.title = title;
    }
    setStatus('saving');
    els.saveBtn.disabled = true;
    try {
      const updated = await api(`/api/documents/${doc.id}`, { method: 'PATCH', body });
      if (state.doc !== doc) return; // user moved on; nothing to update on screen
      const editedMeanwhile = state.editVersion !== version;
      state.doc = updated;
      if (!editedMeanwhile) els.title.value = updated.title;
      state.dirty = editedMeanwhile;
      state.autosaveFailed = false;
      renderHint();
      if (!auto) toast('Saved');
      if (editedMeanwhile) scheduleAutosave();
      refreshList();
    } catch (err) {
      state.dirty = true;
      // Avoid a toast on every keystroke while the server is unreachable.
      if (!auto || !state.autosaveFailed) showError(`${auto ? 'Autosave' : 'Save'} failed: ${err.message}`);
      if (auto) state.autosaveFailed = true;
    }
  }

  // Before leaving the current doc (open another, new, import, switch user): save first.
  async function ensureSaved() {
    clearTimeout(state.autosaveTimer);
    if (state.savePromise) await state.savePromise;
    if (state.dirty) await save();
    return !state.dirty || confirm('Your latest changes could not be saved. Discard them?');
  }

  // ---------- users ----------

  function renderCurrentUser() {
    const u = currentUser();
    els.userAvatar.textContent = u ? initials(u.name) : '?';
    els.userAvatar.style.background = u ? avatarColor(u.username) : '';
    els.userAvatar.classList.toggle('avatar-empty', !u);
    els.userAvatar.title = u ? `Logged in as ${u.name}` : 'Not logged in';
  }

  async function loadUsers() {
    try {
      state.users = await api('/api/users');
      for (const u of state.users) {
        const opt = document.createElement('option');
        opt.value = u.id;
        opt.textContent = `${u.name} (${u.username})`;
        els.userSelect.appendChild(opt);
      }
      // First load in this tab: log in as Alice so reviewers land in a working app.
      if (!state.users.some((u) => u.id === state.userId)) {
        const def = state.users.find((u) => u.username === DEFAULT_USERNAME) || state.users[0];
        state.userId = def ? def.id : '';
      }
      if (state.userId) storageSet('userId', state.userId);
      els.userSelect.value = state.userId;
    } catch (err) {
      showError(err.message);
    }
    renderCurrentUser();
  }

  els.userSelect.onchange = async () => {
    if (!(await ensureSaved())) { els.userSelect.value = state.userId; return; }
    state.userId = els.userSelect.value;
    if (state.userId) storageSet('userId', state.userId);
    else storageRemove('userId');
    state.shareCounts.clear();
    renderCurrentUser();
    closeDoc();
    await refreshList();
    await restoreLastDoc();
  };

  // ---------- document list ----------

  const SHARED_ICON =
    '<svg aria-hidden="true" viewBox="0 0 24 24" width="13" height="13"><path fill="currentColor" d="M16 11a3 3 0 1 0-3-3 3 3 0 0 0 3 3zm-8 0a3 3 0 1 0-3-3 3 3 0 0 0 3 3zm0 2c-2.3 0-7 1.2-7 3.5V19h14v-2.5C15 14.2 10.3 13 8 13zm8 0c-.3 0-.6 0-1 .1a4.2 4.2 0 0 1 2 3.4V19h6v-2.5c0-2.3-4.7-3.5-7-3.5z"/></svg>';

  function matchesFilter(d) {
    if (!state.filter) return true;
    const q = state.filter.toLowerCase();
    return d.title.toLowerCase().includes(q) || d.owner.name.toLowerCase().includes(q) || d.owner.username.includes(q);
  }

  function renderList(listEl, allDocs, kind) {
    listEl.innerHTML = '';
    const docs = allDocs.filter(matchesFilter);
    if (!docs.length) {
      const li = document.createElement('li');
      li.className = 'doc-empty';
      if (state.filter && allDocs.length) li.textContent = `No matches for "${state.filter}".`;
      else li.textContent = kind === 'owned'
        ? 'No documents yet. Create one or import a .txt/.md file.'
        : 'Nothing shared with you yet.';
      listEl.appendChild(li);
      return;
    }
    for (const d of docs) {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'doc-item';
      const active = state.doc && state.doc.id === d.id;
      if (active) { btn.classList.add('active'); btn.setAttribute('aria-current', 'true'); }

      const title = document.createElement('span');
      title.className = 'doc-title';
      title.textContent = d.title;
      btn.title = d.title;

      const sub = document.createElement('span');
      sub.className = 'doc-sub';
      if (kind === 'shared') {
        const badge = document.createElement('span');
        badge.className = 'badge badge-shared';
        badge.textContent = 'Shared';
        sub.append(badge, `by ${d.owner.name} · ${relativeTime(d.updatedAt)}`);
      } else {
        sub.append(`Edited ${relativeTime(d.updatedAt)}`);
        const count = state.shareCounts.get(d.id);
        if (count) {
          const c = document.createElement('span');
          c.className = 'shared-count';
          c.title = `Shared with ${count} ${count === 1 ? 'person' : 'people'}`;
          c.innerHTML = SHARED_ICON;
          c.append(String(count));
          sub.append(c);
        }
      }
      btn.append(title, sub);
      btn.onclick = () => openDoc(d.id);
      li.appendChild(btn);
      listEl.appendChild(li);
    }
  }

  function renderLists() {
    renderList(els.ownedList, state.lists.owned, 'owned');
    renderList(els.sharedList, state.lists.shared, 'shared');
  }

  els.docSearch.addEventListener('input', () => {
    state.filter = els.docSearch.value.trim();
    renderLists();
  });
  els.docSearch.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && els.docSearch.value) {
      els.docSearch.value = '';
      state.filter = '';
      renderLists();
    }
  });

  async function fillShareCounts() {
    const missing = state.lists.owned.filter((d) => !state.shareCounts.has(d.id)).slice(0, 25);
    if (!missing.length) return;
    const forUser = state.userId;
    await Promise.all(missing.map(async (d) => {
      try {
        const full = await api(`/api/documents/${d.id}`);
        if (state.userId === forUser) state.shareCounts.set(d.id, full.sharedWith.length);
      } catch { /* non-critical */ }
    }));
    if (state.userId === forUser) renderList(els.ownedList, state.lists.owned, 'owned');
  }

  function setLoggedInUI(loggedIn) {
    els.newBtn.disabled = !loggedIn;
    els.importInput.disabled = !loggedIn;
    els.welcomeNewBtn.disabled = !loggedIn;
    els.welcomeImportBtn.disabled = !loggedIn;
    els.docSearch.disabled = !loggedIn;
    els.dropzone.classList.toggle('is-disabled', !loggedIn);
    els.emptyText.textContent = loggedIn
      ? 'Create a new document or import a file to get started. Your documents and the ones shared with you are in the sidebar.'
      : 'Choose a user from "Log in as" (top right) to get started. Authentication is mocked, so no password is needed.';
  }

  async function refreshList() {
    const loggedIn = !!state.userId;
    setLoggedInUI(loggedIn);
    if (!loggedIn) {
      state.lists = { owned: [], shared: [] };
      els.ownedList.innerHTML = '';
      els.sharedList.innerHTML = '';
      return;
    }
    const forUser = state.userId;
    try {
      const lists = await api('/api/documents');
      if (state.userId !== forUser) return; // user switched while loading
      state.lists = lists;
      renderLists();
      fillShareCounts();
    } catch (err) {
      showError(err.message);
    }
  }

  // ---------- editor ----------

  function closeDoc() {
    clearTimeout(state.autosaveTimer);
    state.doc = null;
    els.title.value = '';
    els.title.disabled = true;
    els.docHint.textContent = '';
    els.shareBtn.disabled = true;
    els.exportBtn.disabled = true;
    els.aiBtn.disabled = true;
    state.lastRange = null;
    els.editorWrap.classList.add('hidden');
    els.emptyState.classList.remove('hidden');
    setDirty(false);
  }

  function renderHint() {
    const d = state.doc;
    const names = d.sharedWith.map((u) => u.name);
    if (d.isOwner) {
      els.docHint.textContent = names.length
        ? `Owned by you · Shared with ${names.join(', ')}`
        : 'Owned by you · Not shared yet';
    } else {
      els.docHint.textContent = `Shared by ${d.owner.name} · You can edit content (only the owner can rename or share)`;
    }
  }

  function showDoc(doc) {
    clearTimeout(state.autosaveTimer);
    state.doc = doc;
    state.autosaveFailed = false;
    storageSet(lastDocKey(), doc.id);
    if (doc.isOwner) state.shareCounts.set(doc.id, doc.sharedWith.length);
    els.title.value = doc.title;
    els.title.disabled = !doc.isOwner;
    els.title.title = doc.isOwner ? 'Rename document' : 'Only the owner can rename';
    els.shareBtn.disabled = !doc.isOwner;
    els.shareBtn.title = doc.isOwner ? 'Share with other users' : 'Only the owner can share';
    els.exportBtn.disabled = false;
    els.aiBtn.disabled = false;
    state.lastRange = null;
    state.loading = true;
    quill.setContents([]);
    quill.clipboard.dangerouslyPasteHTML(doc.content || '');
    quill.history.clear();
    state.loading = false;
    updateWordCount();
    els.emptyState.classList.add('hidden');
    els.editorWrap.classList.remove('hidden');
    renderHint();
    setDirty(false);
    renderLists();
  }

  async function openDoc(id, { quiet = false } = {}) {
    if (state.doc && state.doc.id === id) return;
    if (!(await ensureSaved())) return;
    try {
      showDoc(await api(`/api/documents/${id}`));
      if (!quiet) quill.focus();
    } catch (err) {
      if (err.status === 403 || err.status === 404) storageRemove(lastDocKey());
      if (!quiet) showError(err.message);
    }
  }

  // Reopen the document this user last had open in this tab.
  async function restoreLastDoc() {
    if (!state.userId) return;
    const id = storageGet(lastDocKey());
    if (!id) return;
    const known = [...state.lists.owned, ...state.lists.shared].some((d) => d.id === id);
    if (!known) { storageRemove(lastDocKey()); return; }
    await openDoc(id, { quiet: true });
  }

  quill.on('text-change', (delta, old, source) => {
    updateWordCount();
    if (!state.loading && state.doc && source === 'user') markEdited();
  });
  els.title.addEventListener('input', () => state.doc && markEdited());
  els.title.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); quill.focus(); }
  });

  els.saveBtn.onclick = () => save();
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      if (state.dirty) save();
    }
  });

  async function createDoc() {
    if (!(await ensureSaved())) return;
    try {
      showDoc(await api('/api/documents', { method: 'POST', body: { title: 'Untitled document' } }));
      await refreshList();
      els.title.focus();
      els.title.select();
      toast('New document created');
    } catch (err) {
      showError(err.message);
    }
  }
  els.newBtn.onclick = createDoc;
  els.welcomeNewBtn.onclick = createDoc;

  // ---------- export ----------

  // A plain <a href> can't send the x-user-id header, so fetch the file and download it from a Blob.
  els.exportBtn.onclick = async () => {
    if (!state.doc) return;
    if (!(await ensureSaved())) return;
    if (state.dirty) return; // chose to keep unsaved edits; don't export stale content
    els.exportBtn.disabled = true;
    try {
      let res;
      try {
        res = await fetch(`/api/documents/${state.doc.id}/export.md`, { headers: { 'x-user-id': state.userId } });
      } catch {
        throw new Error('Network error. Is the server running?');
      }
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `Export failed (${res.status})`);
      }
      const blob = await res.blob();
      const filename = filenameFrom(res.headers.get('Content-Disposition')) || `${state.doc.title}.md`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast(`Exported "${filename}"`);
    } catch (err) {
      showError(err.message);
    } finally {
      els.exportBtn.disabled = !state.doc;
    }
  };

  function filenameFrom(header) {
    if (!header) return '';
    const star = /filename\*=UTF-8''([^;]+)/i.exec(header);
    if (star) {
      try { return decodeURIComponent(star[1]); } catch { /* fall through */ }
    }
    const plain = /filename="([^"]+)"/i.exec(header);
    return plain ? plain[1] : '';
  }

  // ---------- import ----------

  async function importFile(file) {
    if (!file || !state.userId) return;
    const dot = file.name.lastIndexOf('.');
    const ext = dot >= 0 ? file.name.slice(dot).toLowerCase() : '';
    if (!ALLOWED_EXT.includes(ext)) return showError('Unsupported file type. Only .txt and .md files are allowed.');
    if (file.size > MAX_UPLOAD) return showError('File too large. Max size is 1 MB.');
    if (!(await ensureSaved())) return;
    const fd = new FormData();
    fd.append('file', file);
    try {
      const doc = await api('/api/documents/import', { method: 'POST', body: fd });
      showDoc(doc);
      await refreshList();
      toast(`Imported "${file.name}"`);
    } catch (err) {
      showError(`Import failed: ${err.message}`);
    }
  }

  els.importInput.onchange = () => {
    const file = els.importInput.files[0];
    els.importInput.value = '';
    importFile(file);
  };
  els.welcomeImportBtn.onclick = () => els.importInput.click();

  // Drag and drop onto the import area.
  ['dragenter', 'dragover'].forEach((ev) =>
    els.dropzone.addEventListener(ev, (e) => {
      e.preventDefault();
      if (state.userId) els.dropzone.classList.add('is-over');
    })
  );
  ['dragleave', 'drop'].forEach((ev) =>
    els.dropzone.addEventListener(ev, (e) => {
      e.preventDefault();
      els.dropzone.classList.remove('is-over');
    })
  );
  els.dropzone.addEventListener('drop', (e) => {
    if (!state.userId) return showError('Choose a user from "Log in as" first.');
    const files = e.dataTransfer && e.dataTransfer.files;
    if (files && files.length > 1) return showError('Please drop one file at a time.');
    importFile(files && files[0]);
  });
  // Stop files dropped elsewhere from navigating away from the app.
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => e.preventDefault());

  // ---------- share ----------

  function renderShareDialog() {
    const d = state.doc;
    els.collabList.innerHTML = '';
    const people = [{ ...d.owner, role: 'Owner' }, ...d.sharedWith.map((u) => ({ ...u, role: 'Can edit' }))];
    for (const p of people) {
      const li = document.createElement('li');
      const who = document.createElement('span');
      who.className = 'who';
      who.textContent = `${p.name} `;
      const handle = document.createElement('span');
      handle.className = 'muted small';
      handle.textContent = `@${p.username}${p.id === state.userId ? ' (you)' : ''}`;
      who.appendChild(handle);
      const role = document.createElement('span');
      role.className = 'role';
      role.textContent = p.role;
      li.append(makeAvatar(p, true), who, role);
      els.collabList.appendChild(li);
    }

    const taken = new Set(people.map((p) => p.id));
    const candidates = state.users.filter((u) => !taken.has(u.id));
    els.shareUser.innerHTML = '';
    if (!candidates.length) {
      const opt = document.createElement('option');
      opt.textContent = 'Everyone already has access';
      els.shareUser.appendChild(opt);
    } else {
      for (const u of candidates) {
        const opt = document.createElement('option');
        opt.value = u.username;
        opt.textContent = `${u.name} (@${u.username})`;
        els.shareUser.appendChild(opt);
      }
    }
    els.shareUser.disabled = !candidates.length;
    els.shareSubmit.disabled = !candidates.length;
  }

  function setShareMsg(text, kind) {
    els.shareMsg.textContent = text;
    els.shareMsg.className = `form-msg${kind ? ' is-' + kind : ''}`;
  }

  els.shareBtn.onclick = () => {
    if (!state.doc || !state.doc.isOwner) return;
    renderShareDialog();
    setShareMsg('');
    els.shareDialog.showModal();
    (els.shareUser.disabled ? els.shareClose : els.shareUser).focus();
  };
  els.shareClose.onclick = () => els.shareDialog.close();
  els.shareDialog.addEventListener('click', (e) => {
    if (e.target === els.shareDialog) els.shareDialog.close(); // click on backdrop
  });
  els.shareForm.onsubmit = async (e) => {
    e.preventDefault();
    const username = els.shareUser.value;
    if (!username) return setShareMsg('Choose a person to share with.', 'error');
    els.shareSubmit.disabled = true;
    try {
      const updated = await api(`/api/documents/${state.doc.id}/share`, { method: 'POST', body: { username } });
      state.doc.sharedWith = updated.sharedWith;
      state.shareCounts.set(state.doc.id, updated.sharedWith.length);
      const person = updated.sharedWith.find((u) => u.username === username);
      renderHint();
      renderShareDialog();
      renderLists();
      setShareMsg(`Shared with ${person ? person.name : username}. They can now view and edit.`, 'success');
      toast(`Shared with ${person ? person.name : username}`);
    } catch (err) {
      setShareMsg(err.message, 'error');
      els.shareSubmit.disabled = false;
    }
  };

  // ---------- AI assist ----------

  const AI_LABELS = { summarize: 'Summarize', improve: 'Improve writing', fix: 'Fix grammar & spelling', outline: 'Generate outline' };
  const Delta = Quill.import('delta');

  async function loadAiStatus() {
    try {
      const { enabled } = await api('/api/ai/status');
      state.aiEnabled = !!enabled;
    } catch {
      state.aiEnabled = false; // AI is optional; never block the editor
    }
    els.aiWrap.classList.toggle('hidden', !state.aiEnabled);
  }

  quill.on('selection-change', (range) => {
    if (range) state.lastRange = range.length ? range : null; // null range = editor lost focus; keep the last one
  });

  function openAiMenu(open) {
    els.aiMenu.classList.toggle('hidden', !open);
    els.aiBtn.setAttribute('aria-expanded', String(open));
    if (open) els.aiMenu.querySelector('button').focus();
  }
  els.aiBtn.addEventListener('mousedown', (e) => e.preventDefault()); // keep the editor selection
  els.aiBtn.onclick = () => openAiMenu(els.aiMenu.classList.contains('hidden'));
  els.aiMenu.addEventListener('mousedown', (e) => e.preventDefault());
  els.aiMenu.addEventListener('click', (e) => {
    const item = e.target.closest('[data-action]');
    if (!item) return;
    openAiMenu(false);
    runAi(item.dataset.action);
  });
  els.aiMenu.addEventListener('keydown', (e) => {
    const items = [...els.aiMenu.querySelectorAll('[data-action]')];
    const i = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length].focus(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
    if (e.key === 'Escape') { openAiMenu(false); els.aiBtn.focus(); }
  });
  document.addEventListener('click', (e) => {
    if (!els.aiWrap.contains(e.target)) openAiMenu(false);
  });

  function setAiView(view, message) {
    els.aiLoading.classList.toggle('hidden', view !== 'loading');
    els.aiError.classList.toggle('hidden', view !== 'error');
    els.aiPreview.classList.toggle('hidden', view !== 'result');
    els.aiError.textContent = view === 'error' ? message : '';
    els.aiInsert.disabled = view !== 'result';
    els.aiReplace.disabled = view !== 'result' || !(state.ai && state.ai.range);
  }

  async function runAi(action) {
    if (!state.doc) return;
    const range = state.lastRange && state.lastRange.length ? { ...state.lastRange } : null;
    const text = range ? quill.getText(range.index, range.length) : quill.getText();
    const words = text.trim() ? text.trim().split(/\s+/).length : 0;

    const controller = new AbortController();
    state.ai = { range, html: '', controller };
    els.aiTitle.textContent = `AI Assist · ${AI_LABELS[action]}`;
    els.aiScope.textContent = range
      ? `Working on your selection (${words} word${words === 1 ? '' : 's'}).`
      : action === 'outline' && !words
        ? 'Nothing selected and the document is empty, so the outline is based on the title.'
        : `Nothing selected, so working on the whole document (${words} word${words === 1 ? '' : 's'}).`;
    els.aiReplace.title = range ? 'Replace the selected text with the suggestion' : 'Select text in the document to enable replacing';
    els.aiPreview.innerHTML = '';
    setAiView('loading');
    els.aiDialog.showModal();
    els.aiDiscard.focus();

    try {
      const res = await fetch('/api/ai/assist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-user-id': state.userId },
        body: JSON.stringify({ documentId: state.doc.id, action, text }),
        signal: controller.signal,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `AI request failed (${res.status})`);
      if (state.ai !== null && state.ai.controller === controller) {
        state.ai.html = data.html;
        els.aiPreview.innerHTML = data.html; // sanitized on the server with the same allow-list as documents
        setAiView('result');
        els.aiInsert.focus();
      }
    } catch (err) {
      if (err.name === 'AbortError') return; // discarded by the user
      const msg = err.message === 'Failed to fetch' ? 'Network error. Is the server running?' : err.message;
      if (state.ai && state.ai.controller === controller) setAiView('error', msg);
      showError(msg);
    }
  }

  function closeAi() {
    if (state.ai) state.ai.controller.abort();
    state.ai = null;
    if (els.aiDialog.open) els.aiDialog.close();
  }
  els.aiDiscard.onclick = closeAi;
  els.aiClose.onclick = closeAi;
  els.aiDialog.addEventListener('cancel', (e) => { e.preventDefault(); closeAi(); }); // Esc key
  els.aiDialog.addEventListener('click', (e) => { if (e.target === els.aiDialog) closeAi(); });

  // >>> ai-apply (pure helpers; also exercised by a browser test harness)
  // Quill stores each line as text followed by "\n", and the "\n" carries the line's format
  // (heading, list item). A selection that ends just after that "\n" (e.g. triple-click) would
  // otherwise delete the line break and merge the line into the next one.
  function trimTrailingNewline(quill, range) {
    let { index, length } = range;
    while (length > 0 && quill.getText(index + length - 1, 1) === '\n') length--;
    return { index, length };
  }

  // Convert AI HTML to a Delta that always ends with a line break. Quill 2's clipboard.convert
  // drops the trailing "\n" of a plain final paragraph ("<p>x</p>" -> "x"), which would make the
  // result run into whatever line follows it.
  function htmlToBlocks(quill, Delta, html) {
    const delta = quill.clipboard.convert({ html });
    const last = delta.ops[delta.ops.length - 1];
    const endsWithNewline = last && typeof last.insert === 'string' && last.insert.endsWith('\n');
    return endsWithNewline ? delta : delta.concat(new Delta().insert('\n'));
  }

  // Insert AI HTML as new block(s) on the line after the selection (or at the end of the document).
  function aiInsertBelow(quill, Delta, range, html) {
    const pasted = htmlToBlocks(quill, Delta, html);
    let at = quill.getLength(); // after the final line
    if (range) {
      const r = trimTrailingNewline(quill, range);
      const end = Math.min(r.index + r.length, quill.getLength() - 1);
      const [line, offset] = quill.getLine(end);
      if (line) at = end - offset + line.length(); // start of the next line
    }
    quill.updateContents(new Delta().retain(at).concat(pasted), 'user');
    return at + pasted.length();
  }

  // Replace the selection with AI HTML without merging into neighbouring lines.
  function aiReplaceSelection(quill, Delta, range, html) {
    const pasted = htmlToBlocks(quill, Delta, html);
    const { index: s, length } = trimTrailingNewline(quill, range);
    const e = s + length;
    // One plain paragraph = exactly one "\n" in the whole result (the final one) with no block format.
    // (Quill merges it into the preceding text op, e.g. "end.\n", so count characters, not ops.)
    const ops = pasted.ops;
    const newlineCount = ops.reduce(
      (n, op) => n + (typeof op.insert === 'string' ? op.insert.split('\n').length - 1 : 0), 0);
    const last = ops[ops.length - 1];
    const singlePlainParagraph = newlineCount === 1 && !last.attributes;

    if (singlePlainParagraph) {
      // Most common case (improve/fix one paragraph or a sentence): swap the text inline and keep
      // the line's own format, so a heading stays a heading and a list item stays a list item.
      const inline = pasted.slice(0, pasted.length() - 1);
      quill.updateContents(new Delta().retain(s).delete(length).concat(inline), 'user');
      return s + inline.length();
    }

    // Block result (list, heading, several paragraphs): put it on its own lines.
    // Text before the selection on the first line stays there with its original format;
    // text after the selection on the last line stays on its own line after the blocks.
    const [firstLine, firstOffset] = quill.getLine(s);
    const [lastLine, lastOffset] = quill.getLine(e);
    const atLineStart = firstOffset === 0;
    const lastLineEnd = e - lastOffset + (lastLine ? lastLine.length() - 1 : 0); // index of that line's "\n"
    const atLineEnd = e >= lastLineEnd;

    let delta = new Delta().retain(s);
    if (!atLineStart) delta = delta.insert('\n', firstLine ? firstLine.formats() : {}); // end the prefix line
    // When the selection reaches the end of its line, that line's "\n" goes too: the pasted
    // blocks end with their own "\n", so keeping it would leave an empty line behind.
    delta = delta.delete(length + (atLineEnd ? 1 : 0)).concat(pasted);
    quill.updateContents(delta, 'user');
    return s + (atLineStart ? 0 : 1) + pasted.length();
  }
  // <<< ai-apply

  function applyAi(mode) {
    if (!state.ai || !state.ai.html || !state.doc) return;
    const { range, html } = state.ai;
    const caret = mode === 'replace' && range
      ? aiReplaceSelection(quill, Delta, range, html)
      : aiInsertBelow(quill, Delta, range, html);
    quill.setSelection(Math.min(caret, quill.getLength() - 1), 0, 'silent');
    state.lastRange = null;
    closeAi();
    toast(mode === 'replace' ? 'Selection replaced with AI suggestion' : 'AI suggestion inserted');
  }
  els.aiInsert.onclick = () => applyAi('insert');
  els.aiReplace.onclick = () => applyAi('replace');

  // Keep relative times fresh (skip while the user is navigating the list by keyboard).
  setInterval(() => {
    if (state.userId && !els.ownedList.contains(document.activeElement) && !els.sharedList.contains(document.activeElement)) {
      renderLists();
    }
  }, 60000);

  // ---------- init ----------

  (async () => {
    loadAiStatus();
    await loadUsers();
    await refreshList();
    await restoreLastDoc();
  })();
})();
