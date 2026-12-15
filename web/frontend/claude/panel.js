'use strict';
// RIG panel inside Claude (MCP App). Files go from this device straight to
// the user's own RIG account with single-use upload links. Nothing is started
// or paid here: "Bevestig in RIG" opens RIG Studio, where the passkey decides.
(() => {
  const $ = id => document.getElementById(id);
  const config = JSON.parse($('rig-config').textContent);
  const FULL = {x:0,y:0,w:100,h:100};
  const MAX_UPLOAD = 16*1024*1024;
  const IMAGE_TYPES = ['image/jpeg','image/png','image/webp'];
  const VIDEO_TYPES = ['video/mp4','video/webm','video/quicktime'];
  let offer = null, photo = null, motion = null, busy = false, quote = null, nextId = 1, fallbackTimer;
  const pending = new Map();

  // MCP Apps transport: JSON-RPC 2.0 over postMessage with the host.
  const post = message => window.parent.postMessage({jsonrpc:'2.0',...message},'*');
  function request(method, params) {
    const id = nextId++;
    post({id,method,params});
    return new Promise((resolve,reject) => {
      const timer = setTimeout(() => {pending.delete(id);reject(Error('Claude antwoordde niet op tijd.'));}, 120000);
      pending.set(id,{resolve:value => {clearTimeout(timer);resolve(value);},reject:error => {clearTimeout(timer);reject(error);}});
    });
  }
  const notify = (method, params) => post({method,...(params?{params}:{})});
  async function callTool(name, args) {
    const result = await request('tools/call',{name,arguments:args});
    if (result?.isError) throw Error(result.content?.find(c => c.type==='text')?.text || 'RIG is tijdelijk niet beschikbaar.');
    if (!result?.structuredContent) throw Error('RIG gaf geen bruikbaar antwoord.');
    return result.structuredContent;
  }
  const openLink = url => request('ui/open-link',{url}).catch(() => {});

  window.addEventListener('message', event => {
    if (event.source !== window.parent) return;
    const m = event.data;
    if (!m || m.jsonrpc !== '2.0') return;
    if (m.id !== undefined && !m.method && pending.has(m.id)) {
      const p = pending.get(m.id); pending.delete(m.id);
      m.error ? p.reject(Error(m.error.message || 'Claude weigerde deze stap.')) : p.resolve(m.result);
      return;
    }
    if (m.method === 'ui/notifications/tool-result') return showOffer(m.params?.structuredContent);
    if (m.method === 'ui/notifications/host-context-changed') return theme(m.params);
    if (m.method === 'ui/resource-teardown' || m.method === 'ping') return post({id:m.id,result:{}});
  });
  function theme(context) {
    if (context?.theme === 'light' || context?.theme === 'dark') document.documentElement.dataset.theme = context.theme;
  }
  new ResizeObserver(() => notify('ui/notifications/size-changed',{width:document.documentElement.scrollWidth,height:document.documentElement.scrollHeight})).observe(document.body);

  const status = (text, error=false) => {$('status').textContent = text; $('status').classList.toggle('error', error);};
  const videosText = n => n === 1 ? '1 video' : `${n} video’s`;
  const seconds = s => s.toLocaleString('nl-BE',{minimumFractionDigits:1,maximumFractionDigits:1}) + ' s';
  const product = () => offer?.products.find(p => p.id === document.querySelector('input[name=product]:checked')?.value);

  function showOffer(data) {
    if (!data || typeof data.available !== 'boolean' || offer) return;
    clearTimeout(fallbackTimer);
    offer = data;
    $('app').setAttribute('aria-busy','false');
    $('studioLink').onclick = event => {event.preventDefault(); openLink(config.site + '/');};
    $('studio').hidden = false;
    if (!data.available) {$('intro').textContent = 'Voor je account zijn nu geen video’s beschikbaar in Claude. Maak je video in RIG Studio.'; return;}
    $('intro').textContent = data.funding === 'credits'
      ? `Kies je foto en je dansvideo. Je hebt nog ${videosText(data.balanceVideos)}.`
      : 'Kies je foto en je dansvideo. Je ziet eerst de raming voor je eigen fal-account.';
    $('products').replaceChildren(...data.products.map((p, i) => {
      const label = document.createElement('label'); label.className = 'product';
      const input = Object.assign(document.createElement('input'),{type:'radio',name:'product',value:p.id,checked:i===0});
      const name = document.createElement('span'); name.textContent = p.label;
      const cost = document.createElement('small'); cost.textContent = (p.costVideos ? videosText(p.costVideos) + ' · ' : '') + `${p.minSeconds}–${p.maxSeconds} s`;
      input.addEventListener('change', () => {lengths(); render();});
      label.append(input,name,cost); return label;
    }));
    $('form').hidden = false;
    render();
  }

  // Previews of the user's own chosen file, as a local blob URL on a media
  // element created here (never a script or frame).
  const photoPreview = Object.assign(document.createElement('img'), {id:'photoPreview', alt:'Gekozen foto', hidden:true});
  const motionPreview = Object.assign(document.createElement('video'), {id:'motionPreview', muted:true, playsInline:true, preload:'auto', hidden:true});
  $('photo').after(photoPreview); $('motion').after(motionPreview);
  const previewUrls = new Map();
  // Same as Studio: a file name or MIME label cannot make an active document.
  // The preview always carries a literal, non-active media type.
  function previewBlob(file) {
    switch (String(file?.type || '').split(';', 1)[0].trim().toLowerCase()) {
      case 'image/jpeg': return new Blob([file], {type:'image/jpeg'});
      case 'image/png': return new Blob([file], {type:'image/png'});
      case 'image/webp': return new Blob([file], {type:'image/webp'});
      case 'video/mp4': return new Blob([file], {type:'video/mp4'});
      case 'video/quicktime': return new Blob([file], {type:'video/quicktime'});
      case 'video/webm': return new Blob([file], {type:'video/webm'});
      default: throw Error('Dit bestandstype kan niet veilig worden geopend.');
    }
  }
  function show(kind, file) {
    const element = kind === 'image' ? photoPreview : motionPreview, ready = kind === 'image' ? 'load' : 'loadedmetadata';
    if (previewUrls.has(kind)) URL.revokeObjectURL(previewUrls.get(kind));
    const url = URL.createObjectURL(previewBlob(file)); previewUrls.set(kind, url);
    return new Promise((resolve,reject) => {
      const done = () => {cleanup(); resolve();};
      const fail = () => {cleanup(); reject(Error('load'));};
      const cleanup = () => {element.removeEventListener(ready,done); element.removeEventListener('error',fail);};
      element.addEventListener(ready,done); element.addEventListener('error',fail);
      element.src = url;
    });
  }

  $('photo').addEventListener('change', async () => {
    const file = $('photo').files[0]; photo = null; quote = null; $('photoPreview').hidden = true; render();
    if (!file) return;
    if (!IMAGE_TYPES.includes(file.type)) {status('Kies een JPG-, PNG- of WebP-foto.', true); return;}
    try {await show('image', file); photo = file; $('photoPreview').hidden = false; status('');}
    catch {status('Deze foto kan hier niet worden geopend. Probeer een andere foto.', true);}
    render();
  });
  $('motion').addEventListener('change', async () => {
    const file = $('motion').files[0], video = $('motionPreview'); motion = null; quote = null; video.hidden = true; $('clip').hidden = true; render();
    if (!file) return;
    if (!VIDEO_TYPES.includes(file.type)) {status('Kies een MP4-, WebM- of MOV-video.', true); return;}
    try {await show('video', file);}
    catch {status('Deze video kan hier niet worden geopend. Kies een kortere video of gebruik RIG Studio.', true); render(); return;}
    if (!Number.isFinite(video.duration) || video.duration < 3) {status('Kies een video van minstens 3 seconden.', true); render(); return;}
    motion = file; video.hidden = false; $('clip').hidden = false; status('');
    lengths(); render();
  });
  function lengths() {
    const p = product(), video = $('motionPreview');
    if (!p || !motion) return;
    const max = Math.min(p.maxSeconds, Math.floor(video.duration + 1e-3)), current = Number($('length').value) || max;
    $('length').replaceChildren(...Array.from({length:max - p.minSeconds + 1}, (_, i) => {
      const n = p.minSeconds + i; return Object.assign(document.createElement('option'),{value:String(n),textContent:`${n} seconden`,selected:n === Math.min(current,max)});
    }));
    startRange();
  }
  function startRange() {
    const video = $('motionPreview'), range = $('start'), last = Math.max(0, Math.floor((video.duration - Number($('length').value)) * 10) / 10);
    range.max = String(last); if (Number(range.value) > last) range.value = String(last);
    $('startText').textContent = seconds(Number(range.value));
    try {video.currentTime = Number(range.value);} catch {}
  }
  $('length').addEventListener('change', () => {quote = null; startRange(); render();});
  $('start').addEventListener('input', () => {quote = null; startRange(); render();});
  $('keepSound').addEventListener('change', () => {quote = null; render();});
  $('consent').addEventListener('change', render);

  function render() {
    $('prepare').disabled = busy || !offer?.available || !product() || !photo || !motion || !$('consent').checked;
    for (const id of ['photo','motion','start','length','keepSound','consent']) $(id).disabled = busy;
    $('quote').hidden = !quote;
    $('form').hidden = !offer?.available || !!quote;
  }

  async function sha256(blob) {
    const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
    return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2,'0')).join('');
  }
  async function upload(kind, blob, extra) {
    const type = blob.type.split(';')[0];
    if (blob.size < 1 || blob.size > MAX_UPLOAD) throw Error('Dit bestand is groter dan 16 MB. Kies een kortere video.');
    const ticket = await callTool('rig_prepare_upload',{kind,contentType:type,size:blob.size,sha256:await sha256(blob),...extra});
    const response = await fetch(ticket.uploadUrl,{method:'POST',headers:{'content-type':type},body:blob,credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer'});
    let data = null; try {data = await response.json();} catch {}
    if (response.status !== 201 || !data?.id) throw Error(data?.error || 'Het bestand kon niet naar RIG worden gestuurd. Probeer opnieuw.');
    return data;
  }
  async function preparePhoto() {
    return window.rigMedia.prepareImage($('photoPreview'), FULL);
  }
  // The same local MP4 preparation as RIG Studio. When the browser cannot
  // record MP4, a small original file is trimmed by RIG instead.
  // The user's sound choice is never changed silently.
  async function prepareMotion(start, length, keepSound) {
    const media = window.rigMedia, capability = media.preparationCapability({keepSound});
    if (capability.supported) {
      const video = $('motionPreview'), wasMuted = video.muted;
      try {
        const prepared = await media.prepareVideo(video, FULL, start, length, keepSound, p => status(`Je fragment voorbereiden… ${Math.round(p*100)}% · Houd dit venster in beeld.`), {maxDuration:15});
        if (!(prepared?.blob instanceof Blob)) throw Error('Je fragment kon niet worden voorbereid. Probeer opnieuw.');
        return {blob:prepared.blob, extra:{seconds:length, startSeconds:0, keepSound}};
      } finally {video.muted = wasMuted; video.pause();}
    }
    if (motion.size <= MAX_UPLOAD) return {blob:motion, extra:{seconds:length, startSeconds:Math.round(start*1000)/1000, keepSound}};
    if (keepSound && capability.code === 'source-audio') throw Error('Deze browser kan het geluid van je video niet meenemen. Zet "Geluid behouden" uit of gebruik RIG Studio.');
    throw Error(capability.message || 'Deze browser kan je video niet voorbereiden. Gebruik RIG Studio.');
  }

  $('prepare').addEventListener('click', async () => {
    const p = product(), length = Number($('length').value), start = Number($('start').value), keepSound = $('keepSound').checked;
    if (busy || !p || !photo || !motion || !$('consent').checked) return;
    busy = true; render();
    try {
      // Prepare both files first, so a failed clip sends nothing to RIG.
      status('Je foto voorbereiden…');
      const image = await preparePhoto();
      status('Je fragment voorbereiden… Houd dit venster in beeld.');
      const clip = await prepareMotion(start, length, keepSound);
      status('Je foto naar RIG sturen…');
      const imageAsset = await upload('image', image.blob, {});
      status('Je fragment naar RIG sturen…');
      const videoAsset = await upload('video', clip.blob, clip.extra);
      status('Prijs opvragen…');
      quote = await callTool('rig_quote_video',{product:p.id,imageId:imageAsset.id,videoId:videoAsset.id,keepSound:clip.extra.keepSound});
      showQuote(p);
      status('');
    } catch (error) {
      quote = null; status(error?.message || 'Er ging iets mis. Er is niets gestart of betaald.', true);
    } finally {busy = false; render();}
  });
  function showQuote(p) {
    $('quoteTitle').textContent = `${p.label} · ${seconds(quote.durationSeconds)}`;
    if (quote.funding === 'owner-provider') {
      $('quotePrice').textContent = `Raming: ${new Intl.NumberFormat('nl-BE',{style:'currency',currency:'USD',maximumFractionDigits:3}).format(quote.providerEstimateUsdMicros/1e6)} op je eigen fal-account.`;
      $('quoteBalance').textContent = '';
    } else {
      $('quotePrice').textContent = `Prijs: ${videosText(quote.costVideos)}.`;
      $('quoteBalance').textContent = quote.enough ? `Je hebt nog ${videosText(quote.balanceVideos)}.` : `Je hebt nog ${videosText(quote.balanceVideos)}. Koop eerst video’s in RIG.`;
    }
    $('confirm').textContent = quote.enough ? 'Bevestig in RIG' : 'Open RIG';
    request('ui/update-model-context',{content:[{type:'text',text:`RIG-prijs getoond (${quote.funding === 'credits' ? videosText(quote.costVideos) : 'raming eigen fal-account'}). De gebruiker bevestigt en start de video zelf in RIG Studio. Volg daarna met rig_get_recent_generation.`}]}).catch(() => {});
  }
  $('confirm').addEventListener('click', () => {if (quote) openLink(quote.enough ? quote.confirmUrl : config.site + '/');});
  $('restart').addEventListener('click', () => {quote = null; status(''); render();});

  request('ui/initialize',{protocolVersion:'2026-01-26',appInfo:{name:'RIG',version:'1.0.0'},appCapabilities:{}})
    .then(result => {theme(result?.hostContext); notify('ui/notifications/initialized');})
    .catch(() => {});
  // If the host does not forward the tool result, ask RIG directly.
  fallbackTimer = setTimeout(() => {if (!offer) callTool('rig_make_video',{}).then(showOffer).catch(error => {$('intro').textContent = error.message; $('studio').hidden = false;});}, 2500);
  $('studioLink').addEventListener('click', event => {event.preventDefault(); openLink(config.site + '/');});
})();
