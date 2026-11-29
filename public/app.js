(() => {
  const $ = (id) => document.getElementById(id);
  const els = {
    userSelect: $('userSelect'),
    title: $('title'),
    saveStatus: $('saveStatus'),
    saveBtn: $('saveBtn'),
    shareBtn: $('shareBtn'),
    exportBtn: $('exportBtn'),
    newBtn: $('newBtn'),
    importInput: $('importInput'),
    ownedList: $('ownedList'),
    sharedList: $('sharedList'),
    emptyState: $('emptyState'),
    emptyText: $('emptyText'),
    editorWrap: $('editorWrap'),
    docMeta: $('docMeta'),
    errorBar: $('errorBar'),
    errorText: $('errorText'),
    errorClose: $('errorClose'),
    shareDialog: $('shareDialog'),
    shareForm: $('shareForm'),
    shareUsername: $('shareUsername'),
    shareError: $('shareError'),
    shareCancel: $('shareCancel'),
  };

  const state = {
    userId: sessionStorage.getItem('userId') || '',
    doc: null,
    dirty: false,
    loading: false, // suppress change events while loading content
  };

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

  // ---------- helpers ----------

  function showError(msg) {
    els.errorText.textContent = msg;
    els.errorBar.classList.remove('hidden');
  }
  function clearError() {
    els.errorBar.classList.add('hidden');
  }
  els.errorClose.onclick = clearError;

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
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }

  function setDirty(dirty) {
    state.dirty = dirty;
    if (!state.doc) {
      els.saveStatus.textContent = '';
      return;
    }
    els.saveStatus.textContent = dirty ? 'Unsaved changes' : 'Saved';
    els.saveStatus.classList.toggle('dirty', dirty);
    els.saveBtn.disabled = !dirty;
  }

  function confirmDiscard() {
    return !state.dirty || confirm('You have unsaved changes. Discard them?');
  }

  window.addEventListener('beforeunload', (e) => {
    if (state.dirty) {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  // ---------- users ----------

  async function loadUsers() {
    try {
      const users = await api('/api/users');
      for (const u of users) {
        const opt = document.createElement('option');
        opt.value = u.id;
        opt.textContent = `${u.name} (${u.username})`;
        els.userSelect.appendChild(opt);
      }
      if (state.userId && users.some((u) => u.id === state.userId)) {
        els.userSelect.value = state.userId;
      } else {
        state.userId = '';
        sessionStorage.removeItem('userId');
      }
    } catch (err) {
      showError(err.message);
    }
  }

  els.userSelect.onchange = async () => {
    if (!confirmDiscard()) {
      els.userSelect.value = state.userId;
      return;
    }
    state.userId = els.userSelect.value;
    if (state.userId) sessionStorage.setItem('userId', state.userId);
    else sessionStorage.removeItem('userId');
    closeDoc();
    clearError();
    await refreshList();
  };

  // ---------- document list ----------

  function renderList(listEl, docs, showOwner) {
    listEl.innerHTML = '';
    if (!docs.length) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = 'No documents';
      listEl.appendChild(li);
      return;
    }
    for (const d of docs) {
      const li = document.createElement('li');
      li.textContent = d.title;
      li.title = d.title;
      if (state.doc && state.doc.id === d.id) li.classList.add('active');
      if (showOwner) {
        const s = document.createElement('span');
        s.className = 'owner';
        s.textContent = `Owner: ${d.owner.name}`;
        li.appendChild(s);
      }
      li.onclick = () => openDoc(d.id);
      listEl.appendChild(li);
    }
  }

  async function refreshList() {
    const loggedIn = !!state.userId;
    els.newBtn.disabled = !loggedIn;
    els.importInput.disabled = !loggedIn;
    if (!loggedIn) {
      els.ownedList.innerHTML = '';
      els.sharedList.innerHTML = '';
      els.emptyText.textContent = 'Choose a user from “Log in as” to get started.';
      return;
    }
    els.emptyText.textContent = 'Open a document from the sidebar, or create a new one.';
    try {
      const { owned, shared } = await api('/api/documents');
      renderList(els.ownedList, owned, false);
      renderList(els.sharedList, shared, true);
    } catch (err) {
      showError(err.message);
    }
  }

  // ---------- editor ----------

  function closeDoc() {
    state.doc = null;
    els.title.value = '';
    els.title.disabled = true;
    els.shareBtn.disabled = true;
    els.exportBtn.disabled = true;
    els.saveBtn.disabled = true;
    els.editorWrap.classList.add('hidden');
    els.emptyState.classList.remove('hidden');
    setDirty(false);
  }

  function renderMeta() {
    const d = state.doc;
    const shared = d.sharedWith.length ? d.sharedWith.map((u) => u.username).join(', ') : 'nobody';
    els.docMeta.textContent = `Owner: ${d.owner.username}${d.isOwner ? ' (you)' : ''} · Shared with: ${shared}` +
      (d.isOwner ? '' : ' · You can edit content; only the owner can rename or share.');
  }

  function showDoc(doc) {
    state.doc = doc;
    els.title.value = doc.title;
    els.title.disabled = !doc.isOwner;
    els.title.title = doc.isOwner ? '' : 'Only the owner can rename';
    els.shareBtn.disabled = !doc.isOwner;
    els.exportBtn.disabled = false;
    state.loading = true;
    quill.setContents([]);
    quill.clipboard.dangerouslyPasteHTML(doc.content || '');
    quill.history.clear();
    state.loading = false;
    els.emptyState.classList.add('hidden');
    els.editorWrap.classList.remove('hidden');
    renderMeta();
    setDirty(false);
  }

  async function openDoc(id) {
    if (state.doc && state.doc.id === id) return;
    if (!confirmDiscard()) return;
    clearError();
    try {
      showDoc(await api(`/api/documents/${id}`));
      await refreshList();
    } catch (err) {
      showError(err.message);
    }
  }

  quill.on('text-change', (delta, old, source) => {
    if (!state.loading && state.doc && source === 'user') setDirty(true);
  });
  els.title.addEventListener('input', () => state.doc && setDirty(true));

  async function save() {
    if (!state.doc) return;
    const body = { content: quill.root.innerHTML };
    if (state.doc.isOwner) {
      const title = els.title.value.trim();
      if (!title) return showError('Title cannot be empty.');
      if (title !== state.doc.title) body.title = title;
    }
    els.saveBtn.disabled = true;
    els.saveStatus.textContent = 'Saving…';
    try {
      const updated = await api(`/api/documents/${state.doc.id}`, { method: 'PATCH', body });
      state.doc = updated;
      els.title.value = updated.title;
      renderMeta();
      setDirty(false);
      clearError();
      await refreshList();
    } catch (err) {
      setDirty(true);
      showError(err.message);
    }
  }
  els.saveBtn.onclick = save;
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      if (state.dirty) save();
    }
  });

  // ---------- export ----------

  // A plain <a href> can't send the x-user-id header, so fetch the file and download it from a Blob.
  els.exportBtn.onclick = async () => {
    if (!state.doc) return;
    if (state.dirty) {
      await save();
      if (state.dirty) return; // save failed; error already shown
    }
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
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filenameFrom(res.headers.get('Content-Disposition')) || `${state.doc.title}.md`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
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
      try {
        return decodeURIComponent(star[1]);
      } catch {
        /* fall through */
      }
    }
    const plain = /filename="([^"]+)"/i.exec(header);
    return plain ? plain[1] : '';
  }

  els.newBtn.onclick = async () => {
    if (!confirmDiscard()) return;
    clearError();
    try {
      showDoc(await api('/api/documents', { method: 'POST', body: { title: 'Untitled document' } }));
      await refreshList();
      els.title.focus();
      els.title.select();
    } catch (err) {
      showError(err.message);
    }
  };

  // ---------- import ----------

  els.importInput.onchange = async () => {
    const file = els.importInput.files[0];
    els.importInput.value = '';
    if (!file) return;
    const ext = file.name.slice(file.name.lastIndexOf('.')).toLowerCase();
    if (!['.txt', '.md'].includes(ext)) return showError('Unsupported file type. Only .txt and .md files are allowed.');
    if (file.size > 1024 * 1024) return showError('File too large. Max size is 1 MB.');
    if (!confirmDiscard()) return;
    clearError();
    const fd = new FormData();
    fd.append('file', file);
    try {
      showDoc(await api('/api/documents/import', { method: 'POST', body: fd }));
      await refreshList();
    } catch (err) {
      showError(err.message);
    }
  };

  // ---------- share ----------

  els.shareBtn.onclick = () => {
    els.shareUsername.value = '';
    els.shareError.textContent = '';
    els.shareDialog.showModal();
    els.shareUsername.focus();
  };
  els.shareCancel.onclick = () => els.shareDialog.close();
  els.shareForm.onsubmit = async (e) => {
    e.preventDefault();
    const username = els.shareUsername.value.trim();
    if (!username) {
      els.shareError.textContent = 'Enter a username.';
      return;
    }
    try {
      const updated = await api(`/api/documents/${state.doc.id}/share`, { method: 'POST', body: { username } });
      state.doc.sharedWith = updated.sharedWith;
      renderMeta();
      els.shareDialog.close();
    } catch (err) {
      els.shareError.textContent = err.message;
    }
  };

  // ---------- init ----------

  (async () => {
    await loadUsers();
    await refreshList();
  })();
})();
