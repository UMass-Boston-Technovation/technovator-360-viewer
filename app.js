// Shared code for every page: Supabase sign-in, the data store, and demo data.
// Load order in each page: config.js, then supabase-js, then this file.
//
// Every tour is private to the account that made it. Pages call App.requireUser()
// first; it sends signed-out visitors to login.html. The row-level security rules in
// supabase/migrations make sure a user can only ever read or change their own rows
// and photos, whatever this code does.
//
// Add ?demo to any page to try it without Supabase: sample data, kept in memory
// until the page is reloaded.

window.App = (() => {
  const CFG = window.TOUR_CONFIG || {};
  const params = new URLSearchParams(location.search);
  const DEMO = params.has('demo');
  const CONFIGURED = /^https:\/\/[^/]+/.test(CFG.supabaseUrl || '') && !!CFG.supabaseAnonKey &&
    !/YOUR-/.test(CFG.supabaseUrl + CFG.supabaseAnonKey);
  const BUCKET = CFG.photoBucket || 'tour-photos';

  const sb = !DEMO && CONFIGURED && window.supabase ? window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey) : null;

  // ── Links that keep ?demo ────────────────────────────────────────────────
  function link(page, query = {}) {
    const url = new URL(page, location.href);
    for (const [k, v] of Object.entries(query)) if (v !== null && v !== undefined) url.searchParams.set(k, v);
    if (DEMO) url.searchParams.set('demo', '');
    return url.href;
  }

  // Only same-site page paths may be used as a post-sign-in destination.
  function safeNext(raw) {
    if (!raw) return null;
    try {
      const url = new URL(raw, location.href);
      return url.origin === location.origin ? url.href : null;
    } catch { return null; }
  }

  // ── Sign-in ──────────────────────────────────────────────────────────────
  const never = () => new Promise(() => {});

  function goToLogin() {
    const here = location.pathname.split('/').pop() + location.search;
    location.replace(link('login.html', { next: here }));
  }

  // Resolves with the signed-in user, or redirects to the sign-in page.
  async function requireUser() {
    if (DEMO) return { id: 'demo-user', email: 'demo@example.com' };
    if (!sb) { location.replace(link('login.html')); return never(); }
    const { data: { session } } = await sb.auth.getSession();
    if (!session) { goToLogin(); return never(); }
    // Signing out in another tab signs this one out too.
    sb.auth.onAuthStateChange((event) => { if (event === 'SIGNED_OUT' && !signingOut) goToLogin(); });
    return session.user;
  }

  let signingOut = false;
  async function signOut() {
    if (DEMO) { location.href = 'login.html'; return; }
    signingOut = true;
    await sb.auth.signOut();
    location.replace('login.html');
  }

  // Fills a header slot with the account's email and a sign-out button.
  function mountAccount(el, user) {
    const who = document.createElement('span');
    who.className = 'muted account-email';
    who.textContent = user.email || '';
    const out = document.createElement('button');
    out.type = 'button';
    out.className = 'btn';
    out.textContent = 'Sign out';
    out.addEventListener('click', signOut);
    el.replaceChildren(who, out);
    if (DEMO) {
      const badge = document.createElement('span');
      badge.className = 'badge';
      badge.title = 'Not connected to Supabase – sample data, kept only until you reload';
      badge.textContent = 'Demo data';
      el.prepend(badge);
    }
  }

  // ── Errors ───────────────────────────────────────────────────────────────
  class StoreError extends Error {
    constructor(message, info = {}) { super(message); Object.assign(this, info); }
  }

  function check({ data, error }, what) {
    if (error) throw new StoreError(`Could not ${what}: ${error.message}`, { code: error.code, status: error.status ?? error.statusCode });
    return data;
  }

  function describeError(err) {
    const status = Number(err.status);
    if (status === 401 || err.code === 'PGRST301' || /JWT/i.test(err.message)) {
      return 'Your session has expired. Sign in again to keep working.';
    }
    if (status === 413 || /maximum allowed size|too large/i.test(err.message)) {
      return 'That photo is too large to upload (the limit is 50 MB).';
    }
    return err.message || String(err);
  }

  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const SCENE_COLS = 'id,tour_id,title,photo_path,thumb_path,sort_order,description,latitude,longitude,audio_url';
  const HOTSPOT_COLS = 'id,tour_id,scene_id,title,info_text,pitch,yaw';

  // ── Supabase store ───────────────────────────────────────────────────────
  function supabaseStore() {
    const files = () => sb.storage.from(BUCKET);
    async function uploadPhoto(tourId, file, thumb) {
      const { data: { user } } = await sb.auth.getUser();
      if (!user) throw new StoreError('You are signed out.', { status: 401 });
      const stamp = Date.now();
      const safe = file.name.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+/, '') || 'photo.jpg';
      const photo_path = `${user.id}/${tourId}/${stamp}-${safe}`;
      const thumb_path = thumb ? `${user.id}/${tourId}/${stamp}-thumb.jpg` : null;
      check(await files().upload(photo_path, file, { contentType: file.type || 'image/jpeg', upsert: false }), 'upload the photo');
      if (thumb) {
        try {
          check(await files().upload(thumb_path, thumb, { contentType: 'image/jpeg', upsert: false }), 'upload the preview');
        } catch (err) {
          await removeFiles([photo_path]);
          throw err;
        }
      }
      return { photo_path, thumb_path };
    }
    const removeFiles = async (paths) => {
      paths = paths.filter(Boolean);
      if (!paths.length) return;
      const { error } = await files().remove(paths);
      if (error) console.warn('Could not delete photos from storage', error);
    };

    return {
      async listTours() {
        const rows = check(await sb.from('tours')
          .select('id,title,description,updated_at,scenes(thumb_path,photo_path,sort_order)')
          .order('updated_at', { ascending: false }), 'load your tours');
        return rows.map(({ scenes, ...t }) => {
          const first = [...scenes].sort((a, b) => a.sort_order - b.sort_order)[0];
          return { ...t, scene_count: scenes.length, thumb_path: first ? first.thumb_path : null };
        });
      },
      async getTour(id) {
        if (!UUID.test(id || '')) return null;
        return check(await sb.from('tours').select('id,title,description,updated_at').eq('id', id).maybeSingle(), 'load the tour');
      },
      async createTour(fields) {
        return check(await sb.from('tours').insert(fields).select('id,title,description,updated_at').single(), 'create the tour');
      },
      async updateTour(id, fields) {
        return check(await sb.from('tours').update(fields).eq('id', id).select('id,title,description,updated_at').single(), 'save the tour');
      },
      async deleteTour(id) {
        const scenes = check(await sb.from('scenes').select('photo_path,thumb_path').eq('tour_id', id), 'load the tour’s photos');
        check(await sb.from('tours').delete().eq('id', id), 'delete the tour');
        await removeFiles(scenes.flatMap((s) => [s.photo_path, s.thumb_path]));
      },

      async listScenes(tourId) {
        return check(await sb.from('scenes').select(SCENE_COLS).eq('tour_id', tourId)
          .order('sort_order').order('created_at'), 'load the scenes');
      },
      // Uploads the photo (and its preview, if any) under <user id>/<tour id>/, then saves the scene.
      async createScene(tourId, { title, sort_order, file, thumb }) {
        const paths = await uploadPhoto(tourId, file, thumb);
        try {
          return check(await sb.from('scenes').insert({ tour_id: tourId, title, sort_order, ...paths })
            .select(SCENE_COLS).single(), 'save the scene');
        } catch (err) {
          await removeFiles([paths.photo_path, paths.thumb_path]);
          throw err;
        }
      },
      async replaceScenePhoto(scene, { file, thumb }) {
        const paths = await uploadPhoto(scene.tour_id, file, thumb);
        let saved;
        try {
          saved = check(await sb.from('scenes').update(paths).eq('id', scene.id).select(SCENE_COLS).single(), 'save the scene');
        } catch (err) {
          await removeFiles([paths.photo_path, paths.thumb_path]);
          throw err;
        }
        await removeFiles([scene.photo_path, scene.thumb_path]);
        return saved;
      },
      async updateScene(id, fields) {
        return check(await sb.from('scenes').update(fields).eq('id', id).select(SCENE_COLS).single(), 'save the scene');
      },
      async deleteScene(scene) {
        check(await sb.from('scenes').delete().eq('id', scene.id), 'delete the scene');
        await removeFiles([scene.photo_path, scene.thumb_path]);
      },

      async createLink(fields) {
        return check(await sb.from('scene_links').insert(fields).select('id').single(), 'save the scene link');
      },
      async listLinks(tourId) {
        return check(await sb.from('scene_links').select('id,from_scene_id,to_scene_id,label,pitch,yaw').eq('tour_id', tourId), 'load the scene links');
      },

      async listHotspots(tourId) {
        return check(await sb.from('hotspots').select(HOTSPOT_COLS).eq('tour_id', tourId).order('created_at'), 'load the hotspots');
      },
      async createHotspot(fields) {
        return check(await sb.from('hotspots').insert(fields).select(HOTSPOT_COLS).single(), 'save the hotspot');
      },
      async updateHotspot(id, fields) {
        return check(await sb.from('hotspots').update(fields).eq('id', id).select(HOTSPOT_COLS).single(), 'save the hotspot');
      },
      async deleteHotspot(id) {
        check(await sb.from('hotspots').delete().eq('id', id), 'delete the hotspot');
      },

      // Photos are private: the browser gets a signed URL that works for a few hours.
      async photoUrls(paths) {
        paths = [...new Set(paths.filter(Boolean))];
        const out = new Map();
        if (!paths.length) return out;
        const rows = check(await files().createSignedUrls(paths, 4 * 3600), 'open the photos');
        for (const r of rows) if (r.signedUrl) out.set(r.path, r.signedUrl);
        return out;
      }
    };
  }

  // ── Demo store: same interface, in memory ────────────────────────────────
  function demoStore() {
    const data = structuredClone(DEMO_DATA);
    let next = 1000;
    const newId = () => `demo-${next++}`;
    const pause = () => new Promise((r) => setTimeout(r, 120));
    const now = () => new Date().toISOString();
    const copy = (x) => structuredClone(x);
    const urlCache = new Map();

    return {
      async listTours() {
        await pause();
        return data.tours.map((t) => {
          const scenes = data.scenes.filter((s) => s.tour_id === t.id).sort((a, b) => a.sort_order - b.sort_order);
          return { ...copy(t), scene_count: scenes.length, thumb_path: scenes[0]?.thumb_path ?? null };
        }).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
      },
      async getTour(id) { await pause(); return copy(data.tours.find((t) => t.id === id) ?? null); },
      async createTour(fields) {
        await pause();
        const row = { id: newId(), title: '', description: '', ...fields, updated_at: now() };
        data.tours.push(row);
        return copy(row);
      },
      async updateTour(id, fields) {
        await pause();
        const row = data.tours.find((t) => t.id === id);
        Object.assign(row, fields, { updated_at: now() });
        return copy(row);
      },
      async deleteTour(id) {
        await pause();
        data.tours = data.tours.filter((t) => t.id !== id);
        data.scenes = data.scenes.filter((s) => s.tour_id !== id);
        data.hotspots = data.hotspots.filter((h) => h.tour_id !== id);
        data.links = data.links.filter((l) => l.tour_id !== id);
      },
      async listScenes(tourId) {
        await pause();
        return copy(data.scenes.filter((s) => s.tour_id === tourId).sort((a, b) => a.sort_order - b.sort_order));
      },
      async createScene(tourId, { title, sort_order, file, thumb }) {
        await pause();
        const row = {
          id: newId(), tour_id: tourId, title, sort_order, description: '', latitude: null, longitude: null, audio_url: null,
          photo_path: URL.createObjectURL(file), thumb_path: thumb ? URL.createObjectURL(thumb) : null
        };
        data.scenes.push(row);
        return copy(row);
      },
      async replaceScenePhoto(scene, { file, thumb }) {
        await pause();
        const row = data.scenes.find((s) => s.id === scene.id);
        Object.assign(row, { photo_path: URL.createObjectURL(file), thumb_path: thumb ? URL.createObjectURL(thumb) : null });
        return copy(row);
      },
      async updateScene(id, fields) {
        await pause();
        const row = data.scenes.find((s) => s.id === id);
        Object.assign(row, fields);
        return copy(row);
      },
      async deleteScene(scene) {
        await pause();
        data.scenes = data.scenes.filter((s) => s.id !== scene.id);
        data.hotspots = data.hotspots.filter((h) => h.scene_id !== scene.id);
        data.links = data.links.filter((l) => l.from_scene_id !== scene.id && l.to_scene_id !== scene.id);
      },
      async createLink(fields) {
        await pause();
        const row = { id: newId(), label: '', pitch: 0, yaw: 0, ...fields };
        data.links.push(row);
        return copy(row);
      },
      async listLinks(tourId) { await pause(); return copy(data.links.filter((l) => l.tour_id === tourId)); },
      async listHotspots(tourId) { await pause(); return copy(data.hotspots.filter((h) => h.tour_id === tourId)); },
      async createHotspot(fields) {
        await pause();
        const row = { id: newId(), info_text: '', ...fields };
        data.hotspots.push(row);
        return copy(row);
      },
      async updateHotspot(id, fields) {
        await pause();
        const row = data.hotspots.find((h) => h.id === id);
        Object.assign(row, fields);
        return copy(row);
      },
      async deleteHotspot(id) { await pause(); data.hotspots = data.hotspots.filter((h) => h.id !== id); },
      // Demo photos are drawn on the fly: "demo:<hue>:<label>" (full) or "demo-thumb:…" (preview).
      async photoUrls(paths) {
        const out = new Map();
        for (const p of paths.filter(Boolean)) {
          const m = /^demo(-thumb)?:(\d+):(.*)$/.exec(p);
          if (!m) { out.set(p, p); continue; }
          if (!urlCache.has(p)) urlCache.set(p, demoPanorama(m[3], Number(m[2]), m[1] ? 640 : 2048));
          out.set(p, urlCache.get(p));
        }
        return out;
      }
    };
  }

  function demoPanorama(label, hue, width) {
    return demoCanvas(label, hue, width).toDataURL('image/jpeg', width < 1000 ? 0.8 : 0.85);
  }

  function demoCanvas(label, hue, width) {
    const w = width, h = width / 2;
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d');
    const sky = g.createLinearGradient(0, 0, 0, h / 2);
    sky.addColorStop(0, `hsl(${hue} 60% 22%)`);
    sky.addColorStop(1, `hsl(${hue} 55% 68%)`);
    g.fillStyle = sky; g.fillRect(0, 0, w, h / 2);
    const ground = g.createLinearGradient(0, h / 2, 0, h);
    ground.addColorStop(0, `hsl(${hue + 40} 25% 34%)`);
    ground.addColorStop(1, `hsl(${hue + 40} 20% 10%)`);
    g.fillStyle = ground; g.fillRect(0, h / 2, w, h / 2);
    g.fillStyle = '#fff'; g.textAlign = 'center';
    if (width < 1000) {
      g.font = `700 ${w / 22}px system-ui, sans-serif`;
      g.fillText(label, w / 2, h * 0.45);
      return c;
    }
    g.strokeStyle = 'rgba(255,255,255,0.25)'; g.lineWidth = w / 1024;
    g.font = `600 ${w / 72}px system-ui, sans-serif`;
    for (let yaw = -180; yaw < 180; yaw += 30) {
      const x = ((yaw + 180) / 360) * w;
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke();
      g.fillText(`${yaw}°`, x + (yaw === -180 ? w / 64 : 0), h * 0.55);
    }
    g.beginPath(); g.moveTo(0, h / 2); g.lineTo(w, h / 2); g.stroke();
    g.font = `700 ${w / 32}px system-ui, sans-serif`;
    g.fillText(label, w / 2, h * 0.43);
    g.font = `${w / 85}px system-ui, sans-serif`;
    g.fillText('Demo panorama — replace with a real 360° photo', w / 2, h * 0.47);
    return c;
  }

  const toJpeg = (canvas, quality) => new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not draw the example photo.'))), 'image/jpeg', quality));

  // ── Example tour ─────────────────────────────────────────────────────────
  // Every account starts with one example tour of UMass Boston: one scene per building, each
  // with a drawn placeholder photo to replace with a real 360° photo. Scenes are linked in a
  // loop so the viewer's "Go to" arrows work, and the first scene has an example hotspot.
  const EXAMPLE_BUILDINGS = [
    ['Campus Center', 215],
    ['Healey Library', 280],
    ['Wheatley Hall', 30],
    ['McCormack Hall', 340],
    ['Quinn Administration Building', 190],
    ['University Hall', 250],
    ['Integrated Sciences Complex', 150],
    ['Clark Athletic Center', 0],
    ['Residence Halls', 110]
  ];
  const EXAMPLE = {
    title: 'UMass Boston (example)',
    description: 'An example tour with one scene per campus building. Replace each placeholder photo with a real 360° photo, or delete this tour once you have your own.',
    scenes: EXAMPLE_BUILDINGS.map(([title, hue], i) => ({
      title, hue, sort_order: i + 1,
      description: `Placeholder for ${title}. In the editor, select this scene and use “Replace photo” to upload a real 360° photo.`
    })),
    hotspots: [{ scene: 0, title: 'Example hotspot', info_text: 'Hotspots pin a note to a spot in the photo. In the editor, click “Add hotspot”, then click the spot.', pitch: 0, yaw: 0 }]
  };
  const exampleLinks = (n) => EXAMPLE.scenes.length < 2 ? [] : EXAMPLE.scenes.flatMap((s, i) => {
    const next = (i + 1) % n, prev = (i - 1 + n) % n;
    return [
      { from: i, to: next, label: `Next: ${EXAMPLE.scenes[next].title}`, pitch: -5, yaw: 30 },
      { from: i, to: prev, label: `Back: ${EXAMPLE.scenes[prev].title}`, pitch: -5, yaw: -150 }
    ];
  });

  const EXAMPLE_FLAG = 'tour360_example_added';

  // Creates the example tour the first time an account opens My tours. A flag in the account's
  // metadata records that it was added, so deleting the example doesn't bring it back.
  async function ensureExampleTour(user, onProgress = () => {}) {
    if (DEMO || user.user_metadata?.[EXAMPLE_FLAG]) return false;
    const tour = await store.createTour({ title: EXAMPLE.title, description: EXAMPLE.description });
    try {
      const ids = [];
      for (const s of EXAMPLE.scenes) {
        onProgress(`Setting up your example tour: ${s.title} (${s.sort_order} of ${EXAMPLE.scenes.length})…`);
        const name = `${s.title.replace(/[^A-Za-z0-9]+/g, '-').toLowerCase()}.jpg`;
        const file = new File([await toJpeg(demoCanvas(s.title, s.hue, 4096), 0.85)], name, { type: 'image/jpeg' });
        const thumb = await toJpeg(demoCanvas(s.title, s.hue, 640), 0.8);
        const row = await store.createScene(tour.id, { title: s.title, sort_order: s.sort_order, file, thumb });
        await store.updateScene(row.id, { description: s.description });
        ids.push(row.id);
      }
      for (const l of exampleLinks(ids.length)) {
        await store.createLink({ tour_id: tour.id, from_scene_id: ids[l.from], to_scene_id: ids[l.to], label: l.label, pitch: l.pitch, yaw: l.yaw });
      }
      for (const h of EXAMPLE.hotspots) {
        await store.createHotspot({ tour_id: tour.id, scene_id: ids[h.scene], title: h.title, info_text: h.info_text, pitch: h.pitch, yaw: h.yaw });
      }
    } catch (err) {
      // Don't leave half an example behind; it will be tried again next time.
      await store.deleteTour(tour.id).catch((e) => console.warn('Could not remove the partial example tour', e));
      throw err;
    }
    const { error } = await sb.auth.updateUser({ data: { [EXAMPLE_FLAG]: true } });
    if (error) console.warn('Could not record that the example tour was added', error);
    return true;
  }

  // ?demo shows the same example tour, drawn on the fly instead of uploaded.
  const DEMO_DATA = (() => {
    const scenes = EXAMPLE.scenes.map((s, i) => ({
      id: `demo-s${i}`, tour_id: 'demo-1', sort_order: s.sort_order, title: s.title,
      photo_path: `demo:${s.hue}:${s.title}`, thumb_path: `demo-thumb:${s.hue}:${s.title}`,
      description: s.description, latitude: null, longitude: null, audio_url: null
    }));
    return {
      tours: [{ id: 'demo-1', title: EXAMPLE.title, description: EXAMPLE.description, updated_at: '2026-12-07T12:00:00Z' }],
      scenes,
      links: exampleLinks(scenes.length).map((l, i) => ({ id: `demo-l${i}`, tour_id: 'demo-1', from_scene_id: scenes[l.from].id, to_scene_id: scenes[l.to].id, label: l.label, pitch: l.pitch, yaw: l.yaw })),
      hotspots: EXAMPLE.hotspots.map((h, i) => ({ id: `demo-h${i}`, tour_id: 'demo-1', scene_id: scenes[h.scene].id, title: h.title, info_text: h.info_text, pitch: h.pitch, yaw: h.yaw }))
    };
  })();

  const store = DEMO ? demoStore() : sb ? supabaseStore() : null;

  return { DEMO, CONFIGURED, sb, store, ensureExampleTour, link, safeNext, requireUser, signOut, mountAccount, describeError, params };
})();
