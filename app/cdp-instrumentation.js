'use strict';

/**
 * Chrome DevTools Protocol instrumentation for one tab WebContents and its auto-attached
 * worker/service-worker targets. Every observation keeps tab/window/target identity and the
 * request key {tab, target session, request id}; nothing is attributed through a shared
 * active-tab variable.
 */

const { decodeDdp, DDP_DECODER_VERSION } = require('../lib/protocol-decoders/ddp');
const { decodeJsonRpc, JSONRPC_DECODER_VERSION } = require('../lib/protocol-decoders/jsonrpc');
const doh = require('../lib/protocol-decoders/doh');
const { hookSourceFor } = require('./page-hooks');
const { decodeBodies, withFullText } = require('./body-decoder');
const { contractResultFacts } = require('../lib/case-model'); const contractResultsSeen = new WeakMap();
const botCodeSeen = new WeakMap();
const scriptPayloadSeen = new WeakMap();
const chainLookupSeen = new WeakMap();
const { scanCodeForInstructions } = require('../lib/lure-patterns');
const crypto = require('crypto');
/** Service/shared workers reachable from several tabs: targetId → the tab that instruments them. */
const sharedWorkerTargets = new Map();

const MAX_POST_DATA = 20 * 1024 * 1024;
const MAX_BODY = 50 * 1024 * 1024;
const MAX_WS_PAYLOAD = 200000;

/** Chromium ResourceTiming in the journal's snake_case (ms since request_time; -1 where a phase did not happen). */
function snakeTiming(t) { return t ? { request_time: t.requestTime, dns_start: t.dnsStart, dns_end: t.dnsEnd, connect_start: t.connectStart, connect_end: t.connectEnd, ssl_start: t.sslStart, ssl_end: t.sslEnd, send_start: t.sendStart, send_end: t.sendEnd, receive_headers_end: t.receiveHeadersEnd } : undefined; }
function remoteValue(arg) {
  if (!arg) return null;
  const value = arg.value !== undefined ? arg.value : arg.unserializableValue;
  return { type: arg.type, subtype: arg.subtype, value: typeof value === 'string' ? value.slice(0, 10000) : value, description: arg.description?.slice(0, 10000), object_id: arg.objectId };
}

function addressSpace(ip) { const value = String(ip || '').replace(/^::ffff:/, ''); if (!value) return 'unknown'; if (value === '::1' || value === '127.0.0.1' || value.startsWith('127.')) return 'loopback'; if (/^(10\.|192\.168\.|169\.254\.)/.test(value) || /^172\.(1[6-9]|2\d|3[0-1])\./.test(value) || value.startsWith('fc') || value.startsWith('fd') || value.startsWith('fe80:')) return 'local'; return 'public'; }

function shouldStoreBody(mime, url, mode = 'standard') {
  if (mode === 'full') return true;
  if (mode === 'minimal') return false;
  const m = String(mime || '').toLowerCase(); const u = String(url || '').toLowerCase();
  return m.includes('text') || m.includes('json') || m.includes('javascript') || m.includes('xml') || m.includes('html') || m.includes('pdf') || /\.(js|json|html?|css|txt|xml|pdf)([?#]|$)/.test(u);
}

function safeName(value) { return String(value || 'file').replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 120); }

// Bot-gate scripts: a page that loads one is about to compare the claimed browser with the engine.
const GATE_SCRIPT = /challenges\.cloudflare\.com\/turnstile\/v0\/|challenges\.cloudflare\.com\/cdn-cgi\/challenge-platform\/h\/|hcaptcha\.com\/1\/api\.js|google\.com\/recaptcha\/(api|enterprise)\.js|client-api\.arkoselabs\.com/i;
function hostPlatformName() { return process.platform === 'win32' ? 'Windows' : process.platform === 'darwin' ? 'macOS' : 'Linux'; }
function acceptLanguageFor(locale) { const l = String(locale || 'en-US'); const lang = l.split(/[-_]/)[0]; return lang && lang !== l ? `${l},${lang};q=0.9` : l; }
function uaMetadata(profile) {
  const ua = String(profile?.userAgent || '');
  const isEdge = /Edg\//.test(ua); const isSamsung = /SamsungBrowser\//.test(ua);
  // Safari-style UAs carry no client hints at all; only Chromium-family browsers send UA-CH.
  if (!/Chrome\//.test(ua)) return undefined;
  const match = ua.match(isEdge ? /Edg\/([\d.]+)/ : isSamsung ? /SamsungBrowser\/([\d.]+)/ : /Chrome\/([\d.]+)/);
  if (!match) return undefined;
  const full = match[1]; const major = full.split('.')[0]; const browser = isEdge ? 'Microsoft Edge' : isSamsung ? 'Samsung Internet' : 'Google Chrome';
  const chromiumFull = (ua.match(/Chrome\/([\d.]+)/) || [])[1] || full; const chromiumMajor = chromiumFull.split('.')[0];
  const platform = ({ Windows: 'Windows', macOS: 'macOS', Linux: 'Linux', Android: 'Android', iOS: 'iOS' })[profile.platform] || 'Unknown';
  const model = (profile.platform === 'Android' && (ua.match(/Android [\d.]+; ([^)]+)\)/) || [])[1]) || '';
  // Real Chromium always carries a GREASE brand, a non-empty platform version and a full version list with real build numbers; their absence is what bot gates key on when a UA is emulated.
  const grease = { brand: 'Not=A?Brand', version: '24' }; const greaseFull = { brand: 'Not=A?Brand', version: '24.0.0.0' };
  const engineFull = /^\d+\.\d+\.\d+\.\d+$/.test(process.versions.chrome || '') && (process.versions.chrome.split('.')[0] === chromiumMajor) ? process.versions.chrome : chromiumFull;
  const browserFull = /\.0\.0\.0$/.test(full) ? (isEdge ? `${major}.0.3485.94` : engineFull) : full;
  const androidVersion = (ua.match(/Android (\d+(?:\.\d+)*)/) || [])[1];
  const platformVersion = ({ Windows: /Windows 11|Win11/i.test(profile.label || profile.id || '') ? '15.0.0' : '10.0.0', macOS: '15.1.0', Linux: '6.8.0', Android: androidVersion ? `${androidVersion}.0.0`.replace(/^(\d+)\.(\d+)\.0\.0$/, '$1.$2.0') : '14.0.0', iOS: '' })[profile.platform] || '';
  return { brands: [{ brand: 'Chromium', version: chromiumMajor }, grease, { brand: browser, version: major }], fullVersionList: [{ brand: 'Chromium', version: engineFull }, greaseFull, { brand: browser, version: browserFull }], platform, platformVersion, architecture: profile.platform === 'Android' ? 'arm' : 'x86', model: model.replace(/^SAMSUNG /, ''), mobile: Boolean(profile.viewport?.mobile), bitness: '64', wow64: false };
}

/**
 * @param contents Electron WebContents of the tab
 * @param ctx { tabId, windowId, record, health, registry, getCase, mode, profile, pageUrl }
 */
async function attachInstrumentation(contents, ctx) {
  const { tabId, windowId, record, health, registry, getCase, mode, pageUrl, hookNonce, simulation, hookScriptName, onWorkerCrypto, scriptLog, sensitiveIn } = ctx;
  let profile = ctx.profile; let identityOverridden = false; // the identity can change mid-case: bot gates are passed as the machine itself, the lure sees the chosen profile
  const NAV_PLATFORM = { Windows: 'Win32', macOS: 'MacIntel', Linux: 'Linux x86_64', Android: 'Linux armv8l', iOS: 'iPhone' };
  const applyIdentity = async (sessionId, targetType) => {
    const frameLike = !sessionId || targetType === 'iframe';
    if (!profile?.userAgent) {
      // Native: the absence of overrides, not an imitation of the engine. Clearing restores exactly what Chromium reports by itself (UA, client hints, platform, languages, timezone); any re-stated value is one more thing that can disagree with it.
      if (!identityOverridden) return;
      // A renderer that started under an emulated User-Agent keeps reporting it after the override is cleared, so the string has to be stated; it is stated with the engine's own values, read from an unemulated context of this same process (profile.native), never guessed.
      const n = profile.native; const exact = n && n.hints ? { userAgent: n.userAgent, acceptLanguage: (n.languages || []).join(','), platform: n.platform, userAgentMetadata: { brands: n.hints.brands, fullVersionList: n.hints.fullVersionList, platform: n.hints.platform, platformVersion: n.hints.platformVersion, architecture: n.hints.architecture, model: n.hints.model || '', mobile: Boolean(n.hints.mobile), bitness: n.hints.bitness, wow64: Boolean(n.hints.wow64) } } : { userAgent: '' };
      await send('Network.setUserAgentOverride', exact, sessionId);
      if (frameLike) { await send('Emulation.setUserAgentOverride', exact, sessionId); await send('Emulation.setTimezoneOverride', { timezoneId: '' }, sessionId); await send('Emulation.setLocaleOverride', {}, sessionId); }
      return;
    }
    identityOverridden = true;
    const identity = { userAgent: profile.userAgent, acceptLanguage: acceptLanguageFor(profile.locale), platform: profile.navigatorPlatform || NAV_PLATFORM[profile.platform] || '', userAgentMetadata: uaMetadata(profile) };
    // Network.setUserAgentOverride is the one form every target type accepts (page, iframe, dedicated/shared/service worker).
    await send('Network.setUserAgentOverride', identity, sessionId);
    if (frameLike) { await send('Emulation.setUserAgentOverride', identity, sessionId); await send('Emulation.setTimezoneOverride', { timezoneId: profile.timezone || 'UTC' }, sessionId); if (profile.locale) await send('Emulation.setLocaleOverride', { locale: profile.locale }, sessionId); }
  };
  const buildHookConfig = () => ({ script_name: hookScriptName, nearby_devices: simulation?.nearby_devices || 'simulate', passkeys: simulation?.passkeys || 'simulate', device_name: simulation?.device_name, ua_client_hints: !(profile?.userAgent && !uaMetadata(profile)), identity: profile?.userAgent ? { family: /Edg\//.test(profile.userAgent) ? 'edge' : /SamsungBrowser\//.test(profile.userAgent) ? 'samsung' : /Chrome\//.test(profile.userAgent) ? 'chrome' : /Safari\//.test(profile.userAgent) ? 'safari' : 'other', platform: profile.platform, mobile: Boolean(profile.viewport?.mobile) } : null });
  let hookConfig = buildHookConfig();
  /** CDP binding the service-worker hooks report through. Its name is random per tab; the hooks take it off the worker global
   *  before the worker's own script runs (see installWorkerHooks), so the worker cannot see it. */
  const swBinding = `_${crypto.randomBytes(9).toString('hex')}`;
  /** Worker sessions → hook state: queuedFirst while the hooks queued before release still own the first context; contexts hooked. */
  const workerHooks = new Map();
  /** Service-worker side hooks: showNotification, clients.openWindow, push payloads, notification clicks and closes, messages and
   *  subscription changes, reported through the binding as service-worker-event records. They wrap the prototype methods (nothing is
   *  added to the registration or clients objects), give the wrappers the native name, length and source text, call only functions
   *  saved when they install, never call a console method, and record a non-primitive title or option as its type instead of
   *  converting it (which would run the worker's own code). */
  const workerHookSource = (kind) => `(()=>{'use strict';try{
const B=self[${JSON.stringify(swBinding)}];try{delete self[${JSON.stringify(swBinding)}]}catch(_){}
if(typeof B!=='function')return 'error:binding missing';
const RA=Reflect.apply,DP=Object.defineProperty,GOPD=Object.getOwnPropertyDescriptor,OK=Object.keys,JS=JSON.stringify,FTS=Function.prototype.toString,WM=WeakMap,WMget=WeakMap.prototype.get,WMhas=WeakMap.prototype.has,WMset=WeakMap.prototype.set,SSL=String.prototype.slice,IDX=String.prototype.indexOf,CCA=String.prototype.charCodeAt,LC=String.prototype.toLowerCase,AIA=Array.isArray,AEL=EventTarget.prototype.addEventListener,STR=String,PMT=self.PushMessageData&&PushMessageData.prototype.text;
const NATIVE=new WM();
const enc=(v)=>{const t=typeof v;if(t==='string')return JS(v);if(t==='number'||t==='boolean')return STR(v);if(v===null||t!=='object')return 'null';let s;if(AIA(v)){s='[';for(let i=0;i<v.length;i++)s+=(i?',':'')+enc(v[i]);return s+']'}s='{';let first=true;const ks=OK(v);for(let i=0;i<ks.length;i++){const x=v[ks[i]];if(x===undefined)continue;s+=(first?'':',')+JS(ks[i])+':'+enc(x);first=false}return s+'}'};
const emit=(type,data)=>{data.type=type;try{RA(B,undefined,[enc(data)])}catch(_){}};
const str=(v,n)=>{const t=typeof v;const s=v==null?'':t==='string'?v:(t==='number'||t==='boolean'||t==='bigint')?STR(v):'['+t+']';return RA(SSL,s,[0,n])};
const jsonOf=(v,n)=>{if(v===undefined)return undefined;try{return RA(SSL,STR(JS(v)),[0,n])}catch(_){return '[unserializable]'}};
const urlsIn=(text)=>{const out=[];const low=RA(LC,text,[]);let i=0;while(out.length<10){const a=RA(IDX,low,['http',i]);if(a<0)break;let j=a+4;if(RA(CCA,low,[j])===115)j++;if(RA(SSL,low,[j,j+3])!=='://'){i=a+4;continue}if(a>0){const p=RA(CCA,low,[a-1]);if((p>=48&&p<=57)||(p>=97&&p<=122)||p===95){i=a+4;continue}}let k=j+3;while(k<text.length){const c=RA(CCA,text,[k]);if(c<=32||c===34||c===39||c===60||c===62||c===41)break;k++}if(k>j+3)out[out.length]=RA(SSL,text,[a,k]);i=k}return out};
const summary=(title,o)=>{o=(o&&typeof o==='object')?o:{};const data=jsonOf(o.data,2000);const t=str(title,500),b=str(o.body,2000);const acts=[];const al=o.actions;if(AIA(al)){for(let i=0;i<al.length&&i<8;i++){const a=al[i];acts[acts.length]={action:str(a&&a.action,80),title:str(a&&a.title,200)}}}return {title:t,body:b,icon:str(o.icon,500),image:str(o.image,500),tag:str(o.tag,80),data,actions:acts,require_interaction:!!o.requireInteraction,silent:!!o.silent,urls:urlsIn(t+' '+b+' '+(data||''))}};
const ts={toString(){if(RA(WMhas,NATIVE,[this]))return RA(WMget,NATIVE,[this]);return RA(FTS,this,arguments)}}.toString;
const mask=(w,orig)=>{try{DP(w,'name',{value:orig.name});DP(w,'length',{value:orig.length})}catch(_){}RA(WMset,NATIVE,[w,RA(FTS,orig,[])])};
const wrap=(proto,name,make)=>{const d=proto&&GOPD(proto,name);if(!d||typeof d.value!=='function')return 'absent';const w=make(d.value);mask(w,d.value);DP(proto,name,{value:w,writable:d.writable,enumerable:d.enumerable,configurable:d.configurable});return 'wrapped'};
const hooks={};
{const d=GOPD(Function.prototype,'toString');mask(ts,FTS);DP(Function.prototype,'toString',{value:ts,writable:d.writable,enumerable:d.enumerable,configurable:d.configurable});hooks.toString='masked'}
${kind === 'worker' ? '' : `hooks.showNotification=wrap(self.ServiceWorkerRegistration&&ServiceWorkerRegistration.prototype,'showNotification',(orig)=>({showNotification(title,opts){let scope='';try{scope=str(this&&this.scope,300)}catch(_){}const s=summary(title,opts);s.via='service-worker showNotification';s.scope=scope;emit('notification-shown',s);return RA(orig,this,arguments)}}).showNotification);
hooks.openWindow=wrap(self.Clients&&Clients.prototype,'openWindow',(orig)=>({openWindow(url){emit('open-window',{url:str(url,2000)});return RA(orig,this,arguments)}}).openWindow);
const on=(type,fn)=>{try{RA(AEL,self,[type,fn]);hooks[type]='listening'}catch(_){hooks[type]='failed'}};
on('push',(ev)=>{let payload;const d=ev.data;try{payload=d?(PMT?RA(PMT,d,[]):d.text()):undefined}catch(_){payload='[unreadable]'}emit('push-received',{payload:str(payload,4000),has_data:!!d})});
on('notificationclick',(ev)=>{const n=ev.notification;emit('notification-click',{title:str(n&&n.title,200),tag:str(n&&n.tag,80),action:str(ev.action,80),data:jsonOf(n&&n.data,1000)})});
on('notificationclose',(ev)=>{const n=ev.notification;emit('notification-close',{title:str(n&&n.title,200),tag:str(n&&n.tag,80)})});
on('message',(ev)=>emit('message-received',{data:jsonOf(ev.data,1000),origin:str(ev.origin,200)}));
on('pushsubscriptionchange',()=>emit('push-subscription-change',{}));`}
${WORKER_CRYPTO_HOOK}
let scope='';try{scope=str(self.registration&&self.registration.scope,300)}catch(_){}
${kind === 'worker' ? '' : `emit('hooks-installed',{scope,hooks});`}return 'installed:'+enc(hooks);}catch(e){return 'error:'+(e&&e.message)}})()`;
  /** Web Crypto encrypt in a worker: the same probe the page hook sends (app/page-hooks.js), through the binding: a copy of what goes in
   *  and of what comes out (at most 64 KiB each, base64) and the calling script, matched in memory against what was typed on the tab
   *  (app/main.js onCryptoProbe). The call returns the worker's own promise, untouched; typed-array and DataView getters, slice, then,
   *  btoa and String.fromCharCode are the ones saved here, so a worker that patches them sees no call. */
  const WORKER_CRYPTO_HOOK = `hooks.encrypt=(()=>{const SC=self.SubtleCrypto;const SCP=SC&&SC.prototype;const d0=SCP&&GOPD(SCP,'encrypt');if(!d0||typeof d0.value!=='function')return 'absent';
const orig=d0.value;const AB=ArrayBuffer;const TA=Object.getPrototypeOf(Uint8Array.prototype);const DV=self.DataView;const U8=Uint8Array;const FCC=String.fromCharCode;const BTOA=self.btoa;const ERR=Error;const SPLIT=String.prototype.split;const LIO=String.prototype.lastIndexOf;const NUM=Number;
const G=(o,k)=>{try{const x=GOPD(o,k);return x&&x.get}catch(_){return undefined}};
const G_BUF=G(TA,'buffer'),G_OFF=G(TA,'byteOffset'),G_LEN=G(TA,'byteLength'),G_DVBUF=DV&&G(DV.prototype,'buffer'),G_DVOFF=DV&&G(DV.prototype,'byteOffset'),G_DVLEN=DV&&G(DV.prototype,'byteLength'),G_ABLEN=G(AB.prototype,'byteLength'),ABSLICE=AB.prototype.slice,THEN=Promise.prototype.then,KEYALG=self.CryptoKey&&G(CryptoKey.prototype,'algorithm');
const CAP=65536;const NL=FCC(10);
const bytesOf=(x)=>{try{let buf,off,len;try{buf=RA(G_BUF,x,[]);off=RA(G_OFF,x,[]);len=RA(G_LEN,x,[])}catch(_){try{buf=RA(G_DVBUF,x,[]);off=RA(G_DVOFF,x,[]);len=RA(G_DVLEN,x,[])}catch(_){buf=x;off=0;len=RA(G_ABLEN,x,[])}}return {copy:RA(ABSLICE,buf,[off,off+(len<CAP?len:CAP)]),total:len}}catch(_){return null}};
const b64=(ab)=>{try{const u=new U8(ab);let t='';for(let i=0;i<u.length;i++)t+=FCC(u[i]);return BTOA(t)}catch(_){return null}};
const algOf=(a,k)=>{try{const ka=KEYALG?RA(KEYALG,k,[]):null;if(ka&&typeof ka.name==='string')return RA(SSL,ka.name,[0,40])}catch(_){}return typeof a==='string'?RA(SSL,a,[0,40]):''};
const callerOf=()=>{try{let st='';const lim=ERR.stackTraceLimit;let pst;try{pst=ERR.prepareStackTrace;if(pst!==undefined)ERR.prepareStackTrace=undefined}catch(_){}try{ERR.stackTraceLimit=24;st=STR(new ERR().stack||'')}finally{try{ERR.stackTraceLimit=lim}catch(_){}try{if(pst!==undefined)ERR.prepareStackTrace=pst}catch(_){}}
const out=[];const lines=RA(SPLIT,st,[NL]);for(let i=1;i<lines.length&&out.length<8;i++){let l=lines[i];let a=0;while(a<l.length&&RA(CCA,l,[a])===32)a++;if(RA(SSL,l,[a,a+3])!=='at ')continue;l=RA(SSL,l,[a+3]);let fn='',loc=l;if(RA(CCA,l,[l.length-1])===41){const p=RA(LIO,l,['(']);if(p<0)continue;fn=RA(SSL,l,[0,p>0?p-1:0]);loc=RA(SSL,l,[p+1,l.length-1])}if(RA(SSL,fn,[0,6])==='async ')fn=RA(SSL,fn,[6]);const c2=RA(LIO,loc,[':']);const c1=c2>0?RA(LIO,loc,[':',c2-1]):-1;if(c1<=0)continue;const url=RA(SSL,loc,[0,c1]);if(RA(IDX,url,[':'])<0||RA(IDX,url,['<anonymous>'])>=0)continue;out[out.length]={fn:RA(SSL,fn,[0,120]),url:RA(SSL,url,[0,600]),line:NUM(RA(SSL,loc,[c1+1,c2])),col:NUM(RA(SSL,loc,[c2+1]))}}return out.length?out:undefined}catch(_){return undefined}};
const W={encrypt(algorithm,key,data){let input=null,caller=null,alg='';try{input=bytesOf(data);if(input){caller=callerOf()||null;alg=algOf(algorithm,key)}}catch(_){input=null}const p=RA(orig,this,arguments);if(input){try{RA(THEN,p,[(o)=>{try{const ob=bytesOf(o);emit('crypto-probe',{algorithm:alg,input:b64(input.copy),input_bytes:input.total,output:ob?b64(ob.copy):null,output_bytes:ob?ob.total:0,caller:caller})}catch(_){}},()=>{}])}catch(_){}}return p}};
mask(W.encrypt,orig);DP(SCP,'encrypt',{value:W.encrypt,writable:d0.writable,enumerable:d0.enumerable,configurable:d0.configurable});return SCP.encrypt===W.encrypt?'wrapped':'failed'})();`;
  /** Hooks for a worker (service, shared or dedicated). A worker that arrives held (queued: true) gets the binding, Debugger and a one-time
   *  breakpoint before its first script, all queued before it is released: at that pause no worker code has run yet and the
   *  secure-context APIs (showNotification) exist, so the hooks are installed there and Debugger is switched off again, which lets the
   *  worker go on. A worker already running gets the hooks when the commands arrive. If no pause comes within WORKER_PAUSE_MAX_MS
   *  the hooks are evaluated anyway and the record says they ran after the worker started. */
  const WORKER_PAUSE_MAX_MS = 3000;
  const evaluateWorkerHooks = (sessionId, info, contextId, how, pauseUrl) => send('Runtime.evaluate', { expression: workerHookSource(info?.type === 'worker' ? 'worker' : 'service'), silent: true, returnByValue: true, ...(contextId ? { contextId } : {}) }, sessionId).then((r) => {
    const v = r?.result?.value; const ok = typeof v === 'string' && v.startsWith('installed'); let hooks; if (ok) { try { hooks = JSON.parse(v.slice(10)); } catch (_) { hooks = undefined; } } const result = ok ? 'installed' : typeof v === 'string' ? v.slice(0, 200) : r ? 'no value returned' : 'no response';
    const before = how === 'before-script';
    record(ok ? 'worker-hooks-installed' : 'worker-hooks-error', { tab_id: tabId, window_id: windowId, target_session_id: sessionId, target_id: info?.targetId, target_type: info?.type, target_url: info?.url, result, hooks, before_worker_script: before, paused_before_script_url: before ? pauseUrl : undefined, execution_context_id: contextId, note: before ? 'the worker was paused once before its first script ran; the hooks were installed there and the pause was lifted' : `the hooks were evaluated in a worker that had already started (${how})` });
    if (!ok) health.issue('worker.hooks', `${info?.type === 'worker' ? 'Web Worker' : 'Service-worker'} hooks did not install: ${result}`, { tab_id: tabId, target_url: info?.url });
  });
  const installWorkerHooks = (sessionId, info, queued, contextId) => {
    let st = workerHooks.get(sessionId); if (!st) { st = { queuedFirst: false, waitingPause: false, contexts: new Set(), info }; workerHooks.set(sessionId, st); }
    send('Runtime.addBinding', { name: swBinding }, sessionId);
    if (!queued) { st.contexts.add(contextId); evaluateWorkerHooks(sessionId, info, contextId, 'attached to a running worker'); return; }
    st.queuedFirst = true; st.waitingPause = true;
    const fallback = (why) => { if (!st.waitingPause) return; st.waitingPause = false; clearTimeout(st.guard); send('Debugger.disable', {}, sessionId); evaluateWorkerHooks(sessionId, info, undefined, why); };
    send('Debugger.enable', {}, sessionId).then((r) => { if (!r) fallback('Debugger could not be enabled'); });
    send('Debugger.setInstrumentationBreakpoint', { instrumentation: 'beforeScriptExecution' }, sessionId).then((r) => { if (!r) fallback('the breakpoint before the first script could not be set'); });
    st.fallback = fallback;
  };
  /** Called as a held worker is released: the pause before its first script is waited for at most WORKER_PAUSE_MAX_MS from here. */
  const armWorkerGuard = (sessionId) => { const st = workerHooks.get(sessionId); if (!st || !st.waitingPause || st.guard || !st.fallback) return; st.guard = setTimeout(() => st.fallback(`no pause before the first script within ${WORKER_PAUSE_MAX_MS} ms of release`), WORKER_PAUSE_MAX_MS); st.guard.unref?.(); };
  /** The one-time pause before a held worker's first script: install the hooks, then switch Debugger off (which resumes the worker). */
  const onWorkerPaused = (sessionId, params) => {
    const st = workerHooks.get(sessionId); if (!st) return;
    if (!st.waitingPause) { send('Debugger.disable', {}, sessionId); return; }
    st.waitingPause = false; clearTimeout(st.guard);
    evaluateWorkerHooks(sessionId, st.info, undefined, params?.reason === 'instrumentation' ? 'before-script' : `paused (${String(params?.reason || 'unknown').slice(0, 40)})`, params?.data?.url).finally(() => send('Debugger.disable', {}, sessionId));
  };
  /** A worker's encrypt call, from the binding: at most 600 a minute per worker, decoded and handed to the main process (onWorkerCrypto). */
  const onWorkerCryptoProbe = (sessionId, d) => { try {
    if (!getCase() || typeof onWorkerCrypto !== 'function') return; const st = workerHooks.get(sessionId); if (!st) return; const now = Date.now();
    if (!st.cryptoWindow || now - st.cryptoWindow > 60000) { st.cryptoWindow = now; st.cryptoCount = 0; } st.cryptoCount += 1; if (st.cryptoCount > 600) return;
    const bytes = (x) => (typeof x === 'string' && x.length <= 87400 ? Buffer.from(x, 'base64') : null); const t = targetSessions.get(sessionId) || st.info || {};
    onWorkerCrypto({ algorithm: String(d.algorithm || '').slice(0, 40), input: bytes(d.input), input_bytes: Number(d.input_bytes) || 0, output: bytes(d.output), output_bytes: Number(d.output_bytes) || 0, caller: Array.isArray(d.caller) ? d.caller : undefined, page_url: pageUrl() }, { target_type: t.type, target_url: t.url, target_id: t.targetId, target_session_id: sessionId });
  } catch (_) { /* best effort */ } };
  const claimWorker = (info) => { const key = info?.targetId; if (!key) return true; const owner = sharedWorkerTargets.get(key); if (owner && owner.tabId !== tabId && !owner.contents.isDestroyed()) return false; sharedWorkerTargets.set(key, { tabId, contents }); return true; };
  const authenticators = new Map(); // session key → virtual authenticator id
  const mintedCredentials = []; // full credential records (with private keys) kept in memory only, so a passkey minted on one origin still works after cross-site navigations
  let lastMainOrigin = null; let mainFrameId = null; let pendingWebAuthnRecreate = false; let webAuthnVerify = false;
  /** Chromium re-creates the DevTools WebAuthn handler on cross-process navigations and the virtual environment goes with it; recreate the authenticator and restore the credentials it had minted. */
  const recreateWebAuthn = async (sessionId, targetLabel) => { if (!simulation || simulation.passkeys === 'deny') return; await send('WebAuthn.disable', {}, sessionId); authenticators.delete(sessionId || 'page'); await applyWebAuthn(sessionId, targetLabel); const id = authenticators.get(sessionId || 'page'); if (!id) return; let restored = 0; for (const credential of mintedCredentials) { const ok = await send('WebAuthn.addCredential', { authenticatorId: id, credential }, sessionId); if (ok) restored += 1; } if (mintedCredentials.length) record('passkey-credentials-restored', { tab_id: tabId, window_id: windowId, target_session_id: sessionId || null, target: targetLabel, restored, known: mintedCredentials.length }); };
  const applyWebAuthn = async (sessionId, targetLabel) => {
    if (!simulation || simulation.passkeys === 'deny') return;
    const enabled = await send('WebAuthn.enable', { enableUI: false }, sessionId);
    if (!enabled) { record('passkey-authenticator-error', { tab_id: tabId, window_id: windowId, target_session_id: sessionId || null, target: targetLabel, message: 'WebAuthn domain unavailable' }); return; }
    const added = await send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: 'internal', hasResidentKey: true, hasUserVerification: true, hasLargeBlob: false, hasCredBlob: false, hasMinPinLength: false, hasPrf: false, automaticPresenceSimulation: true, isUserVerified: true, defaultBackupEligibility: true, defaultBackupState: true } }, sessionId);
    if (added?.authenticatorId) authenticators.set(sessionId || 'page', added.authenticatorId);
    record(added ? 'passkey-authenticator-ready' : 'passkey-authenticator-error', { tab_id: tabId, window_id: windowId, target_session_id: sessionId || null, target: targetLabel, authenticator_id: added?.authenticatorId, kind: 'virtual-ctap2-internal', note: 'a recorder-owned virtual authenticator answers passkey ceremonies; every credential it mints is journaled and belongs to nobody' });
  };
  const applyGeolocation = async (sessionId, targetLabel) => { if (!simulation || !simulation.geolocation) return; const g = simulation.geolocation; const ok = await send('Emulation.setGeolocationOverride', { latitude: g.latitude, longitude: g.longitude, accuracy: g.accuracy }, sessionId); record(ok ? 'geolocation-override-applied' : 'geolocation-override-error', { tab_id: tabId, window_id: windowId, target_session_id: sessionId || null, target: targetLabel, label: g.label, latitude: g.latitude, longitude: g.longitude, accuracy: g.accuracy, note: 'the page receives these coordinates when geolocation is granted; the host position is never exposed' }); };
  if (!contents || contents.isDestroyed()) return { attached: false, detach() {} };
  const dbg = contents.debugger;
  try { dbg.attach('1.3'); } catch (error) { record('debugger-attach-error', { tab_id: tabId, window_id: windowId, message: error.message }); health.issue('cdp.network', `Debugger attach failed: ${error.message}`, { tab_id: tabId }); return { attached: false, detach() {} }; }
  const targetSessions = new Map();
  // A page dialog (alert, confirm, prompt, beforeunload) holds the page until it is answered. One left open when the recording
  // finished ended the recorder with a native abort when the debugger was detached, before the case was sealed. The open dialog is
  // remembered so that it can be shown to whoever drives the tab, and closed (and the closing journaled) before finish goes on.
  let openDialog = null;
  const closeDialog = async (accept, by, at) => { const d = openDialog; if (!d) return null; let error = null; try { await dbg.sendCommand('Page.handleJavaScriptDialog', { accept: Boolean(accept) }, d.session || undefined); } catch (e) { error = String(e && e.message || e).slice(0, 200); } if (openDialog === d) openDialog = null; record('javascript-dialog-closed-by-recorder', { tab_id: tabId, source_id: 'cdp.page', dialog_type: d.dialog_type, accepted: Boolean(accept), by: by || 'recorder', at: at || null, open_for_ms: Date.now() - d.opened_ms, error: error || undefined, note: at === 'finish' ? 'the dialog was still open when the recording was finished; the recorder closed it so that the page could be read and left' : undefined }); return { dialog_type: d.dialog_type, error }; };
  const detachedSessions = new Set(); // detaches are noted at once: attach setup runs outside the queue and checks this before registering a target
  const responses = new Map();
  // Every request from the moment it is sent until the browser reports its end, with the body bytes reported so far. What is left here
  // when the recording finishes had not ended: it is stated as such and the bytes that arrived are kept (marked partial).
  const open = new Map();
  const quiet = (method, params, sessionId) => { let timer = null; const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(null), 5000); timer.unref?.(); }); return Promise.race([dbg.sendCommand(method, params, sessionId || undefined), timeout]).then((r) => { clearTimeout(timer); return r; }).catch(() => { clearTimeout(timer); return null; }); };
  // The browser gives up an answer's bytes after a request is aborted, so they must be in hand before that. An answer still in transfer
  // STREAM_AFTER_MS after its headers is asked for its bytes so far and for each later piece as it arrives (Network.streamResourceContent).
  // A transfer that ends normally is read whole as before and this copy is dropped. Held copies are bounded; past the bound it is stated.
  const STREAM_AFTER_MS = Number(process.env.FWR_STREAM_AFTER_MS || 700); const STREAM_TOTAL_MAX = 150 * 1024 * 1024; let streamHeld = 0;
  const dropStream = (o) => { if (o && o.streamSize) { streamHeld -= o.streamSize; o.streamSize = 0; } if (o) { o.buffered = null; o.pieces = null; } };
  const holdPiece = (o, buf, first) => { if (o.streamOver || !buf) return; if (o.streamSize + buf.length > MAX_BODY || streamHeld + buf.length > STREAM_TOTAL_MAX) { dropStream(o); o.streamOver = true; return; } o.streamSize += buf.length; streamHeld += buf.length; if (first) o.buffered = buf; else (o.pieces = o.pieces || []).push(buf); };
  const startStream = (key, o) => { if (open.get(key) !== o || o.streaming || !o.response || !getCase() || !shouldStoreBody(o.response.mimeType, o.response.url, mode)) return; o.streaming = quiet('Network.streamResourceContent', { requestId: o.requestId }, o.sessionId).then((st) => { if (st && typeof st.bufferedData === 'string' && open.get(key) === o) { o.streamed = true; holdPiece(o, Buffer.from(st.bufferedData, 'base64'), true); } }); };
  // Bytes of an answer whose transfer did not end (aborted by the page, or still open at the end of the recording). Never stored as a complete body.
  const keepPartial = async (o, state) => {
    const current = getCase(); if (!current || !o || !o.response) return;
    const res = o.response; const b = { ...o.base, page_url: pageUrl(), request_id: o.requestId, url: res.url };
    if (!shouldStoreBody(res.mimeType, res.url, mode)) { health.increment('cdp.network', 'response-bodies-skipped-by-policy'); record('response-body-not-requested', { ...b, mime_type: res.mimeType, reason: 'capture-policy', body_status: 'not-requested' }); return; }
    let raw = null; let via = null;
    if (o.streaming) await o.streaming;
    if (o.streamed && !o.streamOver) { raw = Buffer.concat([o.buffered || Buffer.alloc(0)].concat(o.pieces || [])); via = 'Network.streamResourceContent'; }
    const body = raw && raw.length ? null : await quiet('Network.getResponseBody', { requestId: o.requestId }, o.sessionId);
    if (body && typeof body.body === 'string') { raw = body.base64Encoded ? Buffer.from(body.body, 'base64') : Buffer.from(body.body, 'utf8'); via = 'Network.getResponseBody'; }
    if ((!raw || !raw.length) && state === 'open-at-finish' && !o.streaming) { const st = await quiet('Network.streamResourceContent', { requestId: o.requestId }, o.sessionId); if (st && typeof st.bufferedData === 'string') { raw = Buffer.from(st.bufferedData, 'base64'); via = 'Network.streamResourceContent'; } }
    dropStream(o);
    if (!getCase()) return;
    if (raw && raw.length && raw.length <= MAX_BODY) {
      let filename = 'response.partial'; try { filename = `${safeName(new URL(res.url).pathname.split('/').pop() || 'response')}.partial`; } catch (_) { /* keep default */ }
      const artifact = current.addArtifact({ kind: 'response-body-partial', name: filename, data: raw, mime: res.mimeType || 'application/octet-stream', metadata: { source_url: res.url, tab_id: tabId, window_id: windowId, request_id: o.requestId, target_session_id: o.sessionId || null, partial: true, transfer_state: state } });
      health.increment('cdp.network', 'response-bodies-partial');
      record('response-body-partial', { ...b, artifact_id: artifact.artifact_id, sha256: artifact.sha256, byte_length: artifact.size, body_status: 'partial', transfer_state: state, bytes_received: o.received, encoded_bytes_received: o.encoded, read_via: via, note: state === 'aborted' ? 'The request ended before the answer was complete. These are the bytes that had arrived.' : 'The transfer had not ended when the recording finished. These are the bytes that had arrived by then.' });
      record('artifact-created', { ...b, artifact_id: artifact.artifact_id, artifact_kind: artifact.kind, sha256: artifact.sha256, size: artifact.size, source_url: res.url });
    } else { const over = Boolean(raw && raw.length > MAX_BODY); health.increment('cdp.network', 'response-bodies-unavailable'); record('response-body-unavailable', { ...b, reason: over ? 'body-over-50MiB-limit' : o.streamOver ? 'partial-bytes-over-the-held-limit' : state === 'aborted' ? 'transfer-aborted-bytes-not-readable' : 'transfer-open-at-finish-bytes-not-readable', body_status: over ? 'truncated' : 'unavailable', transfer_state: state, bytes_received: o.received, encoded_bytes_received: o.encoded }); }
  };
  const flushOpen = async () => {
    for (const [key, o] of [...open]) { open.delete(key); if (!getCase()) return;
      record('network-open-at-finish', { ...o.base, page_url: pageUrl(), request_id: o.requestId, url: o.response ? o.response.url : o.url, method: o.method, resource_type: o.type, response_started: Boolean(o.response), status: o.response ? o.response.status : undefined, mime_type: o.response ? o.response.mimeType : undefined, bytes_received: o.received, encoded_bytes_received: o.encoded, data_reports: o.chunks, last_data_timestamp_browser: o.lastData, note: o.response ? 'The browser had reported the start of an answer and not its end when the recording finished.' : 'The browser had reported no answer for this request when the recording finished.' + (mode === 'full' ? ' The NetLog of this case records the bytes of every connection, including any that had arrived for this request.' : '') });
      health.increment('cdp.network', 'open-at-finish');
      /* The bytes that had arrived are read outside the chain (up to three commands per transfer, each given 15 s: on foxnews.com reading them one after another held every later event of the tab for 13.7 s); flushOpen() as the recorder calls it waits for them */ if (o.response && o.received > 0) bodySoon(() => keepPartial(o, 'open-at-finish')); else dropStream(o);
      responses.delete(key);
    }
  };
  const webSocketUrls = new Map();
  // A command that never answers must not stall the serialized event chain (that would freeze capture for the whole tab); time out, journal it, and move on.
  const COMMAND_TIMEOUT_MS = Number(process.env.FWR_CDP_COMMAND_TIMEOUT_MS || 15000);
  const send = (method, params = {}, sessionId) => { let timer = null; const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve({ __timeout: true }), COMMAND_TIMEOUT_MS); timer.unref?.(); }); return Promise.race([dbg.sendCommand(method, params, sessionId || undefined), timeout]).then((result) => { clearTimeout(timer); if (result && result.__timeout) { if (getCase()) { record('capture-source-error', { tab_id: tabId, window_id: windowId, target_session_id: sessionId || null, source: method, message: `no response within ${COMMAND_TIMEOUT_MS} ms` }); health.increment('cdp.network', 'command-timeouts'); } return null; } return result; }).catch((error) => { clearTimeout(timer); if (getCase()) { record('capture-source-error', { tab_id: tabId, window_id: windowId, target_session_id: sessionId || null, source: method, message: error.message }); health.increment('cdp.network', 'command-errors'); } return null; }); };
  // Code a page builds and runs at run time. eval(text), new Function(text) and a timer given a string compile a script that
  // no request carried: a kit runs what it read from a contract, or what it decrypted, this way, and the case had no record of it.
  // The debugger interface reports every script the engine compiles (Debugger.scriptParsed); one with no address of its own, 256
  // characters or more, compiled from running script (the event names the caller), is such code. Its source is asked for and kept as
  // an artifact, with its hash, its beginning and who ran it. Nothing is put into the page, and pauses are switched off (a page's own
  // debugger statements do not stop it). At most 80 a tab and 16 MiB of source a tab; the same source is kept once.
  // The debugger domain is not switched on from the start: recorded that way, a check page alone gave 80 pieces of such code, about
  // 100 MB, and ordinary pages gave tens from their tag managers. (Whether the interface changes how a check goes was not shown:
  // medium.com was held at its check in one of four visits with it and in one of five without.) It is switched on for a tab from a signal on
  // (startCodeWatch): the page sends a JSON-RPC request (a kit runs what it reads from a contract straight after the answer), or the
  // main process asks (ClickFix steps found in the page's markup, a command written to the clipboard). What a page ran before the
  // signal is not recorded. scriptLog: 'signal' (default), 'always' or 'never'.
  const RUNTIME_CODE_MIN = 256; const RUNTIME_CODE_MAX = 80; const RUNTIME_CODE_BYTES = 16 * 1024 * 1024; const pageDebugSessions = new Set(); const runtimeCode = { n: 0, bytes: 0, seen: new Map(), said: false };
  const onScriptParsed = (params, sessionId) => { try {
    if (!getCase() || params.url || params.hasSourceURL || !(params.length >= RUNTIME_CODE_MIN) || !params.stackTrace || !(params.stackTrace.callFrames || []).length) return;
    if (runtimeCode.n >= RUNTIME_CODE_MAX) { if (!runtimeCode.said) { runtimeCode.said = true; record('code-run-from-string-limit', { tab_id: tabId, window_id: windowId, limit: RUNTIME_CODE_MAX, note: 'Eighty pieces of code built and run by this tab were recorded; further ones are not.' }); } return; }
    runtimeCode.n += 1; const top = params.stackTrace.callFrames[0] || {}; const info = targetSessions.get(sessionId || 'page') || {};
    send('Debugger.getScriptSource', { scriptId: params.scriptId }, sessionId).then((r) => { const current = getCase(); const src = r && typeof r.scriptSource === 'string' ? r.scriptSource : null; if (!current || src === null) return;
      const sha = crypto.createHash('sha256').update(src, 'utf8').digest('hex'); const prior = runtimeCode.seen.get(sha); if (prior) { prior.times += 1; return; } const entry = { times: 1 }; runtimeCode.seen.set(sha, entry);
      let withheld = false; try { withheld = typeof sensitiveIn === 'function' && Boolean(sensitiveIn(src)); } catch (_) { withheld = false; }
      let artifact = null; const tooBig = src.length > 4 * 1024 * 1024 || runtimeCode.bytes + src.length > RUNTIME_CODE_BYTES; if (!withheld && !tooBig) { artifact = current.addArtifact({ kind: 'runtime-code', name: 'runtime-code.js.txt', data: Buffer.from(src, 'utf8'), mime: 'text/plain', metadata: { tab_id: tabId, window_id: windowId, target_session_id: sessionId || null, caller_url: String(top.url || '').slice(0, 500) } }); runtimeCode.bytes += src.length; }
      let lure = null; try { lure = withheld ? null : scanCodeForInstructions(src); } catch (_) { lure = null; }
      record('code-run-from-string', { tab_id: tabId, window_id: windowId, page_url: pageUrl(), frame_id: params.executionContextAuxData && params.executionContextAuxData.frameId, target_type: info.type || 'page', target_url: info.url, target_session_id: sessionId || null, source_id: 'cdp.debugger', length: src.length, sha256: sha, artifact_id: artifact ? artifact.artifact_id : undefined, starts_with: withheld ? undefined : src.replace(/\s+/g, ' ').slice(0, 200), caller: { url: String(top.url || '').slice(0, 500), function_name: String(top.functionName || '').slice(0, 80), line: top.lineNumber, column: top.columnNumber }, clickfix_instructions: lure ? lure.text : undefined, clipboard_write_in_code: lure ? lure.clipboard_write : undefined, source_withheld: withheld ? 'the code holds a value typed into a sensitive field' : tooBig ? 'over the size kept for such code' : undefined, note: 'A script the page compiled from text at run time (eval, Function, or a timer given a string): it has no address of its own. Reported by the browser as it compiled it; the caller is the running script that had it compiled.' });
      if (artifact) record('artifact-created', { tab_id: tabId, window_id: windowId, page_url: pageUrl(), artifact_id: artifact.artifact_id, artifact_kind: artifact.kind, sha256: artifact.sha256, size: artifact.size, source_id: 'cdp.debugger' });
    }).catch(() => { /* the script was collected before its source was read */ }); } catch (_) { /* derived: the page's requests are the record */ } };
  let codeWatch = scriptLog === 'always';
  const watchSession = async (sessionId) => { const k = sessionId || ''; if (pageDebugSessions.has(k)) return; pageDebugSessions.add(k); const on = await send('Debugger.enable', { maxScriptsCacheSize: 16 * 1024 * 1024 }, sessionId); if (on) await send('Debugger.setSkipAllPauses', { skip: true }, sessionId); };
  const startCodeWatch = (reason) => { if (codeWatch || scriptLog === 'never' || !getCase()) return false; codeWatch = true; try { record('runtime-code-watch-started', { tab_id: tabId, window_id: windowId, page_url: pageUrl(), reason: String(reason || 'a signal').slice(0, 200), source_id: 'cdp.debugger', note: 'From here on, code this tab compiles from text at run time (eval, Function) is recorded (code-run-from-string). What it ran before this is not.' }); } catch (_) { /* case closed */ } for (const [k, info] of targetSessions) { if (k === 'page' || (info && info.type === 'iframe')) watchSession(k === 'page' ? undefined : k).catch(() => {}); } return true; };
  const rpcSeen = (method, params) => { if (codeWatch || scriptLog !== 'signal') return; let text = null; if (method === 'Network.requestWillBeSent') text = params && params.request && params.request.hasPostData ? params.request.postData : null; else if (method === 'Network.webSocketFrameSent') text = params && params.response ? params.response.payloadData : null; if (typeof text !== 'string' || text.length < 20 || text.length > 65536) return; const head = text.slice(0, 2048); if (head.indexOf('"jsonrpc"') >= 0 && /"method"\s*:\s*"/.test(head)) startCodeWatch('the page sent a JSON-RPC request'); };
  const enableTarget = async (sessionId, targetInfo) => {
    targetSessions.set(sessionId || 'page', targetInfo || { type: 'page' });
    // A service/shared worker is auto-attached by every same-origin tab; only the first tab instruments it (and workers are never paused at start: a paused worker reached from two page sessions deadlocks in Chromium).
    const shareKey = targetInfo?.targetId && /^(service_worker|shared_worker)$/.test(targetInfo.type || '') ? targetInfo.targetId : null;
    if (shareKey && sessionId) { const owner = sharedWorkerTargets.get(shareKey); if (owner && owner.tabId !== tabId && !owner.contents.isDestroyed()) { targetSessions.get(sessionId).sharedWith = owner.tabId; record('related-target-shared', { tab_id: tabId, window_id: windowId, target_session_id: sessionId, target_id: targetInfo.targetId, target_type: targetInfo.type, target_url: targetInfo.url, instrumented_by_tab: owner.tabId, note: 'worker already instrumented through another tab; events are journaled once under that tab' }); return; } sharedWorkerTargets.set(shareKey, { tabId, contents }); }
    if (sessionId) record('related-target-attaching', { tab_id: tabId, window_id: windowId, target_session_id: sessionId, target_id: targetInfo?.targetId, target_type: targetInfo?.type, target_url: targetInfo?.url });
    await send('Network.enable', { maxTotalBufferSize: 100 * 1024 * 1024, maxResourceBufferSize: 50 * 1024 * 1024, maxPostDataSize: 2 * 1024 * 1024 }, sessionId);
    if (codeWatch && (!sessionId || (targetInfo?.type || '') === 'iframe')) await watchSession(sessionId);
    // Runtime stays off for page and iframe targets: an enabled Runtime domain is visible to anti-bot scripts (console serialisation fires property getters, the classic CDP tell), and the page console is taken from the WebContents instead. Workers keep it for their hook channel.
    if (sessionId && /^(service_worker|shared_worker)$/.test(targetInfo?.type || '')) await send('Runtime.enable', {}, sessionId); // not dedicated workers: bot gates run their checks there; their hooks (Web Crypto) report through the binding, which needs no Runtime.enable
    await send('Log.enable', {}, sessionId);
    if (sessionId) await applyIdentity(sessionId, targetInfo?.type || '');
    if (sessionId) {
      if ((targetInfo?.type || '') === 'iframe') { await send('Page.enable', {}, sessionId); await send('Page.addScriptToEvaluateOnNewDocument', { source: hookSourceFor(hookNonce, hookConfig), runImmediately: true }, sessionId); await applyGeolocation(sessionId, 'iframe'); await applyWebAuthn(sessionId, 'iframe'); record('related-frame-instrumented', { tab_id: tabId, window_id: windowId, target_session_id: sessionId, target_id: targetInfo?.targetId, target_url: targetInfo?.url, note: 'out-of-process iframe: network, console and main-world hooks attached' }); }
      await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter: [{ type: 'worker', exclude: false }, { type: 'shared_worker', exclude: false }, { type: 'service_worker', exclude: false }, { type: 'iframe', exclude: false }] }, sessionId);
      if (detachedSessions.has(sessionId)) { record('related-target-detached-during-setup', { tab_id: tabId, window_id: windowId, target_session_id: sessionId, target_id: targetInfo?.targetId, target_type: targetInfo?.type, target_url: targetInfo?.url, note: 'the target went away while recording was being switched on; its events up to then are journaled' }); targetSessions.delete(sessionId); return; }
      try { registry.registerTarget({ tabId, targetId: String(targetInfo?.targetId || sessionId), targetSessionId: sessionId, targetType: targetInfo?.type || 'unknown', url: targetInfo?.url || '' }); } catch (_) { /* duplicate attach */ }
      record('related-target-attached', { tab_id: tabId, window_id: windowId, target_session_id: sessionId, target_id: targetInfo?.targetId, target_type: targetInfo?.type, target_url: targetInfo?.url });
      health.increment('cdp.network', 'related-targets');
    }
  };
  // Response bodies are fetched outside the ordered chain. The events of a tab are handled one after another, in the order
  // DevTools sent them, and a finished request used to wait there for its body (a command to the browser and back, the body as
  // base64): every later event of the tab waited behind it. On a page of 1,355 requests the recorder's thread was idle more than
  // half the time and requests were still journaled a median 6.3 s after they were sent. The request's own events are journaled in
  // order as before; its body is asked for at once, up to six at a time, and journaled when it arrives (response-body-captured
  // names the request). flushOpen() waits for the bodies still on their way.
  let wallOffset = null; // wall clock less DevTools' monotonic clock, from the latest request
  const BODY_PARALLEL = 6; const bodyJobs = new Set(); const bodyWaiting = []; let bodyRunning = 0;
  const runBody = (job) => { bodyRunning += 1; let p = null; p = Promise.resolve().then(job).catch((error) => { if (getCase()) record('capture-source-error', { tab_id: tabId, window_id: windowId, source: 'Network.getResponseBody', message: error.message }); }).then(() => { bodyRunning -= 1; bodyJobs.delete(p); const next = bodyWaiting.shift(); if (next) runBody(next); }); bodyJobs.add(p); };
  const bodySoon = (job) => { if (bodyRunning < BODY_PARALLEL) runBody(job); else bodyWaiting.push(job); };
  const drainBodies = async () => { while (bodyJobs.size) await Promise.all([...bodyJobs]); };
  /* A request body given to fetch as a ReadableStream (sent over HTTP/2 or later) is not reported by DevTools at all: no postData, and getRequestPostData has none. It is sent with no content-length, where an empty body is sent with content-length 0. A POST, PUT or PATCH that DevTools gives no body for, whose headers as sent carry no content-length and whose mode is cors or same-origin (Chromium refuses a stream in no-cors mode, and some no-cors pings with no body are sent with no length), is journaled as request-body-streamed, so the case says that a body left that the recorder could not read instead of implying there was none. The two halves come in either order */
  const bodyHalf = new Map(); const streamedHalf = (key, part) => { const prior = bodyHalf.get(key) || {}; const both = Object.assign(prior, part); bodyHalf.set(key, both); if (bodyHalf.size > 2000) { const first = bodyHalf.keys().next().value; bodyHalf.delete(first); } return both.req && both.sent ? (bodyHalf.delete(key), both) : null; };
  const onMessage = async (_event, method, params, rawSessionId) => {
    const sessionId = rawSessionId || undefined; // Electron reports '' for the page target; CDP rejects empty ids
    if (sessionId && targetSessions.get(sessionId)?.sharedWith && method !== 'Target.detachedFromTarget') return;
    const activeCase = getCase();
    if (!activeCase) return;
    if (method === 'Target.attachedToTarget') { await enableTarget(params.sessionId, params.targetInfo); return; }
    if (method === 'Target.detachedFromTarget') { { const st = workerHooks.get(params.sessionId); if (st) { st.waitingPause = false; clearTimeout(st.guard); } workerHooks.delete(params.sessionId); } const info = targetSessions.get(params.sessionId); if (info?.targetId && sharedWorkerTargets.get(info.targetId)?.tabId === tabId) sharedWorkerTargets.delete(info.targetId); targetSessions.delete(params.sessionId); registry.detachTarget({ tabId, targetSessionId: params.sessionId }); record('related-target-detached', { tab_id: tabId, window_id: windowId, target_session_id: params.sessionId, target_id: params.targetId }); return; }
    const targetInfo = targetSessions.get(sessionId || 'page') || {};
    const base = { tab_id: tabId, window_id: windowId, page_url: pageUrl(), frame_id: params?.frameId, loader_id: params?.loaderId, target_id: targetInfo.targetId || String(contents.id), target_type: targetInfo.type || 'page', target_url: targetInfo.url, target_session_id: sessionId || null, source_id: 'cdp.network' };
    const requestKey = (requestId) => `${sessionId || 'page'}:${requestId}`;
    switch (method) {
      case 'Network.requestWillBeSent': {
        const req = params.request || {}; if (typeof params.wallTime === 'number' && typeof params.timestamp === 'number') wallOffset = params.wallTime - params.timestamp;
        if (ctx.onGate && !sessionId && GATE_SCRIPT.test(String(req.url || ''))) { try { ctx.onGate({ tabId, provider: /cloudflare/i.test(req.url) ? 'cloudflare-turnstile' : /hcaptcha/i.test(req.url) ? 'hcaptcha' : /recaptcha/i.test(req.url) ? 'recaptcha' : 'arkose', url: req.url, page_url: params.documentURL || pageUrl() }); } catch (_) { /* best effort */ } }
        let postData = typeof req.postData === 'string' ? req.postData : undefined;
        // a body given as text with replacement characters and no byte entries (a Blob mixing text and binary) lost bytes in that
        // text: its exact bytes are asked for and journaled as base64 beside it, so what was sent can still be read
        const entryBytes = Array.isArray(req.postDataEntries) && req.postDataEntries.length > 0 && req.postDataEntries.every((x) => x && typeof x.bytes === 'string');
        let exactBase64; let exactSource;
        // a body given with byte entries whose text is not those bytes read as UTF-8 (an ArrayBuffer or typed-array body such as
        // encrypted output: Chromium then gives the bytes as Latin-1 text, or with replacement characters): the entries are the bytes
        // that were sent, joined and journaled as base64 beside the text, so the body can be read exactly and matched as bytes
        if (req.hasPostData && entryBytes && req.postDataEntries.reduce((n, x) => n + x.bytes.length, 0) <= MAX_POST_DATA) { try { const joined = Buffer.concat(req.postDataEntries.map((x) => Buffer.from(x.bytes, 'base64'))); if (postData === undefined || joined.toString('utf8') !== postData) { exactBase64 = joined.toString('base64'); exactSource = postData === undefined ? 'Network.requestWillBeSent postDataEntries (no text form was given)' : 'Network.requestWillBeSent postDataEntries (the text form is not the bytes read as UTF-8)'; if (postData === undefined) postData = joined.toString('utf8'); } } catch (_) { exactBase64 = undefined; } }
        if (req.hasPostData && (postData === undefined || (!entryBytes && postData.includes('\uFFFD')))) {
          const recovered = await send('Network.getRequestPostData', { requestId: params.requestId }, sessionId);
          if (typeof recovered?.postData === 'string') { if (recovered.base64Encoded) { exactBase64 = recovered.postData; exactSource = 'Network.getRequestPostData (the text form lost bytes)'; if (postData === undefined) postData = Buffer.from(exactBase64, 'base64').toString('utf8'); } else if (postData === undefined) postData = recovered.postData; }
        }
        const captured = postData !== undefined;
        health.increment('cdp.network', 'requests');
        if (!/^(data|blob|about):/i.test(String(req.url || ''))) open.set(requestKey(params.requestId), { requestId: params.requestId, sessionId, url: req.url, method: req.method, type: params.type, response: null, received: 0, encoded: 0, chunks: 0, lastData: undefined, base: { tab_id: base.tab_id, window_id: base.window_id, frame_id: base.frame_id, loader_id: base.loader_id, target_id: base.target_id, target_type: base.target_type, target_url: base.target_url, target_session_id: base.target_session_id, source_id: 'cdp.network' } });
        if (req.hasPostData) health.increment('cdp.network', captured ? 'request-bodies-captured' : 'request-bodies-unavailable');
        { const both = streamedHalf(requestKey(params.requestId), { req: { url: req.url, method: req.method, bodyless: /^(POST|PUT|PATCH)$/i.test(String(req.method || '')) && !req.hasPostData } }); if (both && both.req.bodyless && both.sent.length === null && /^(cors|same-origin)$/.test(both.sent.mode)) { health.increment('cdp.network', 'request-bodies-streamed'); record('request-body-streamed', { ...base, source_id: 'cdp.network', request_id: params.requestId, url: req.url, method: req.method, transfer_encoding_chunked: both.sent.chunked || undefined, note: 'Sent with no content-length and no body reported by DevTools: the body was given to fetch as a stream, which DevTools does not report. The request left with a body the recorder could not read; what it carried is not in the case.' }); } }
        const savedRequest = record('network-request', { ...base, source_id: 'cdp.network', request_id: params.requestId, url: req.url, method: req.method, resource_type: params.type, request_headers: req.headers, has_post_data: Boolean(req.hasPostData), post_data: postData?.slice(0, MAX_POST_DATA), post_data_truncated: Boolean(postData && postData.length > MAX_POST_DATA), post_data_entries: Array.isArray(req.postDataEntries) ? req.postDataEntries.length : undefined, post_data_base64: exactBase64 ? exactBase64.slice(0, MAX_POST_DATA) : undefined, post_data_base64_truncated: exactBase64 ? exactBase64.length > MAX_POST_DATA : undefined, post_data_base64_source: exactBase64 ? exactSource : undefined, upload_body_status: req.hasPostData ? (captured ? (postData.length > MAX_POST_DATA ? 'truncated' : 'captured-text') : 'unavailable-to-cdp') : 'no-request-body-observed', initiator: params.initiator, referrer_policy: req.referrerPolicy, is_same_site: req.isSameSite, redirect_response: params.redirectResponse ? { status: params.redirectResponse.status, status_text: params.redirectResponse.statusText, url: params.redirectResponse.url, headers: params.redirectResponse.headers, protocol: params.redirectResponse.protocol, remote_ip: params.redirectResponse.remoteIPAddress, remote_port: params.redirectResponse.remotePort, timing: snakeTiming(params.redirectResponse.timing) } : undefined, redirect_has_extra_info: params.redirectHasExtraInfo, timestamp_browser: params.timestamp, wall_time: params.wallTime });
        // a body the page compressed before sending: decoded from its exact bytes into a derived event linked to the request
        if (req.hasPostData) { let decs = []; try { decs = decodeBodies({ entries: exactBase64 ? [{ bytes: exactBase64 }] : req.postDataEntries, text: postData }); } catch (_) { decs = []; } for (const dec of decs) { health.increment('decoder.body', dec.decoded ? 'bodies-decoded' : 'bodies-not-decoded'); record('network-body-decoded', withFullText({ ...base, source_id: 'decoder.body', transport: 'http', direction: 'request', request_id: params.requestId, url: req.url, derived: true, raw_event_id: savedRequest?.event_id, ...dec }, dec)); } }
        // compressed data in the query string (base64 of gzip or zlib, or LZ-string): decoded the same way, marked part: 'address'
        { const u = String(req.url || ''); const qi = u.indexOf('?'); if (qi >= 0 && u.length - qi > 24 && /^(https?|wss?):/i.test(u)) { let decs = []; try { decs = decodeBodies({ text: u.slice(qi + 1).split('#')[0], textOnly: true }); } catch (_) { decs = []; } for (const dec of decs) { health.increment('decoder.body', 'addresses-decoded'); record('network-body-decoded', withFullText({ ...base, source_id: 'decoder.body', transport: 'http', direction: 'request', part: 'address', request_id: params.requestId, url: req.url, derived: true, raw_event_id: savedRequest?.event_id, ...dec }, dec)); } } }
        if (typeof postData === 'string' && /^\s*[[{]/.test(postData)) { const rpc = decodeJsonRpc(postData.slice(0, MAX_POST_DATA)); for (const message of rpc.messages) { health.increment('decoder.jsonrpc', message.sensitive_method ? 'sensitive-calls' : 'calls'); record('protocol-message', { ...base, source_id: 'decoder.jsonrpc', request_id: params.requestId, transport: 'http', direction: 'request', url: req.url, derived: true, raw_event_id: savedRequest?.event_id, decoder_version: JSONRPC_DECODER_VERSION, timestamp_browser: params.timestamp, ...message }); } }
        break;
      }
      case 'Network.responseReceived': {
        const res = params.response || {};
        if (ctx.onGate && !sessionId && res.headers && Object.keys(res.headers).some((k) => k.toLowerCase() === 'cf-mitigated' && /challenge/i.test(String(res.headers[k])))) { try { ctx.onGate({ tabId, provider: 'cloudflare-managed-challenge', url: res.url, page_url: params.type === 'Document' ? res.url : pageUrl() }); } catch (_) { /* best effort */ } }
        health.increment('cdp.network', 'responses');
        record('network-response', { ...base, request_id: params.requestId, url: res.url, status: res.status, status_text: res.statusText, mime_type: res.mimeType, protocol: res.protocol, response_headers: res.headers, remote_ip: res.remoteIPAddress, remote_port: res.remotePort, address_space: addressSpace(res.remoteIPAddress), encoded_data_length: res.encodedDataLength, from_disk_cache: res.fromDiskCache, from_service_worker: res.fromServiceWorker, from_prefetch_cache: res.fromPrefetchCache, security_state: res.securityState, security_details: res.securityDetails ? { protocol: res.securityDetails.protocol, cipher: res.securityDetails.cipher, subject_name: res.securityDetails.subjectName, issuer: res.securityDetails.issuer, san_list: res.securityDetails.sanList?.slice(0, 20), valid_from: res.securityDetails.validFrom, valid_to: res.securityDetails.validTo } : undefined, timing: snakeTiming(res.timing), timestamp_browser: params.timestamp });
        responses.set(requestKey(params.requestId), { url: res.url, mimeType: res.mimeType, status: res.status, targetSessionId: sessionId, fromServiceWorker: res.fromServiceWorker });
        { const key = requestKey(params.requestId); const o = open.get(key); if (o) { o.response = { url: res.url, mimeType: res.mimeType, status: res.status }; const t = setTimeout(() => startStream(key, o), STREAM_AFTER_MS); t.unref?.(); } }
        break;
      }
      case 'Network.dataReceived': { const o = open.get(requestKey(params.requestId)); if (o) { o.received += params.dataLength || 0; o.encoded += params.encodedDataLength || 0; o.chunks += 1; o.lastData = params.timestamp; if (typeof params.data === 'string' && params.data) holdPiece(o, Buffer.from(params.data, 'base64'), false); } break; }
      case 'Network.loadingFinished': {
        { const k = requestKey(params.requestId); dropStream(open.get(k)); open.delete(k); }
        record('network-complete', { ...base, request_id: params.requestId, encoded_data_length: params.encodedDataLength, timestamp_browser: params.timestamp });
        const key = requestKey(params.requestId); const res = responses.get(key);
        if (res && shouldStoreBody(res.mimeType, res.url, mode)) {
          bodySoon(async () => {
          const body = await send('Network.getResponseBody', { requestId: params.requestId }, sessionId);
          const current = getCase();
          if (body && typeof body.body === 'string' && current) {
            const raw = body.base64Encoded ? Buffer.from(body.body, 'base64') : Buffer.from(body.body, 'utf8');
            // A PDF opened as a page is drawn by Chromium's viewer, and CDP then hands back the viewer's wrapper page, not the document. Storing that as "the PDF" would be false evidence,
            // and reading the real bytes would take a second request to the site, so say plainly that they are not held. The viewer's own download button stores them as a download.
            if (String(res.mimeType || '').toLowerCase().includes('application/pdf') && raw.subarray(0, 5).toString('latin1') !== '%PDF-') { health.increment('cdp.network', 'response-bodies-unavailable'); record('response-body-unavailable', { ...base, request_id: params.requestId, reason: 'pdf-drawn-by-built-in-viewer', body_status: 'unavailable', note: 'The page was a PDF shown by the built-in viewer. Its bytes cannot be read here without a second request to the site, so none was made. Use the download button in the PDF toolbar to keep the file as inert evidence.' }); return; }
            if (raw.length <= MAX_BODY) {
              let filename = 'response.body'; try { filename = `${safeName(new URL(res.url).pathname.split('/').pop() || 'response')}.body`; } catch (_) { /* keep default */ }
              const artifact = current.addArtifact({ kind: 'response-body', name: filename, data: raw, mime: res.mimeType || 'application/octet-stream', metadata: { source_url: res.url, tab_id: tabId, window_id: windowId, request_id: params.requestId, target_session_id: sessionId || null } });
              health.increment('cdp.network', 'response-bodies-captured');
              if (String(res.url || '').includes('/cdn-cgi/trace') && raw.length < 4096) { const seen = raw.toString('utf8').split('\n').find((line) => line.startsWith('ip=')); if (seen) record('client-address-observed', { ...base, request_id: params.requestId, address: seen.slice(3).trim().slice(0, 60), reported_by: res.url, how: 'the site\u2019s own trace endpoint, requested by the page', artifact_id: artifact.artifact_id }); }
              record('response-body-captured', { ...base, artifact_id: artifact.artifact_id, sha256: artifact.sha256, byte_length: artifact.size, request_id: params.requestId, encoding: body.base64Encoded ? 'base64-decoded' : 'utf8', body_status: 'captured' });
              record('artifact-created', { ...base, artifact_id: artifact.artifact_id, artifact_kind: artifact.kind, sha256: artifact.sha256, size: artifact.size, request_id: params.requestId, source_url: res.url });
              // A Telegram bot's token or API address, or a Discord webhook's address, in code or markup the page loaded (a kit kept its bot in telegramConfig.js and was reported as clear). Derived view: the body artifact is the evidence and holds the token; the event names the bot's number, never the token. At most 20 a case session.
              if (raw.length <= 2097152 && /javascript|ecmascript|html|json|^text\//i.test(String(res.mimeType || '')) && (botCodeSeen.get(current) || 0) < 20) { try { for (const f of require('../lib/lure-patterns').scanCodeForBotEndpoints(raw.toString('utf8'))) { botCodeSeen.set(current, (botCodeSeen.get(current) || 0) + 1); record('bot-endpoint-in-code', { ...base, source_id: 'cdp.network', request_id: params.requestId, url: res.url, mime_type: res.mimeType || '', ...f, artifact_id: artifact.artifact_id, sha256: artifact.sha256, derived: true, note: 'Found in the body of this response as it was loaded. The token, if any, is in the body artifact and not in this event.' }); } } catch (_) { /* a body that cannot be read as text stays as the artifact */ } }
              // Page code that looks a host up on a blockchain and can add a script to the page (a fake installer asked an Ethereum name record for the host of its next script on the first click). Read as text, never run; the body artifact is the evidence. At most 10 a case session.
              if (raw.length <= 2097152 && /javascript|ecmascript|html/i.test(String(res.mimeType || '')) && (chainLookupSeen.get(current) || 0) < 10) { try { const txt = raw.toString('utf8'); if (txt.indexOf('eth_call') >= 0) { for (const f of require('../lib/script-readers').scanCodeForChainLookup(txt, res.mimeType)) { chainLookupSeen.set(current, (chainLookupSeen.get(current) || 0) + 1); record('chain-lookup-code-served', { ...base, source_id: 'cdp.network', request_id: params.requestId, url: res.url, mime_type: res.mimeType || '', ...f, is_page: String(res.url || '').split('#')[0] === String(base.page_url || '').split('#')[0], artifact_id: artifact.artifact_id, sha256: artifact.sha256, derived: true, note: 'The text of this response holds code that makes a blockchain contract call and makes a script element. Read as text at capture; it was not run by the recorder.' }); } } } catch (_) { /* a body that cannot be read as text stays as the artifact */ } }
              // A response that is a PowerShell script and not a page, a style sheet, page script or data (a bare IP address of a ClickFix chain served one as the page). Read as text, never run; the body artifact is the evidence. At most 10 a case session.
              if (raw.length >= 40 && raw.length <= 8388608 && !/html|javascript|ecmascript|json|css|xml|image\/|font|video\/|audio\//i.test(String(res.mimeType || '')) && (scriptPayloadSeen.get(current) || 0) < 10) { try { const sp = require('../lib/script-readers').scanBodyForScriptPayload(raw.subarray(0, 400000).toString('utf8')); if (sp) { scriptPayloadSeen.set(current, (scriptPayloadSeen.get(current) || 0) + 1); record('script-payload-served', { ...base, source_id: 'cdp.network', request_id: params.requestId, url: res.url, mime_type: res.mimeType || '', ...sp, byte_length: raw.length, is_page: String(res.url || '').split('#')[0] === String(base.page_url || '').split('#')[0], artifact_id: artifact.artifact_id, sha256: artifact.sha256, derived: true, note: 'The body of this response reads as a script of that language. It was kept as an inert file and was not run.' }); } } catch (_) { /* a body that cannot be read as text stays as the artifact */ } }
              // What a contract read returned (a next-stage address, script source, or bytes), decoded from a JSON-RPC answer whose result is an ABI string or bytes value. Derived view: the body artifact is the evidence. At most 40 a case session.
              if (raw.length >= 140 && raw.length <= 8388608 && (raw[0] === 0x7b || raw[0] === 0x5b) && raw.subarray(0, 2048).toString('latin1').indexOf('"result"') >= 0 && (contractResultsSeen.get(current) || 0) < 40) { try { let rpcHost = ''; try { rpcHost = new URL(res.url).hostname; } catch (_) { /* keep empty */ } for (const f of contractResultFacts(raw.toString('utf8')).slice(0, 8)) { contractResultsSeen.set(current, (contractResultsSeen.get(current) || 0) + 1); record('contract-read-result', { ...base, source_id: 'cdp.network', request_id: params.requestId, url: res.url, rpc_host: rpcHost, ...f, decoded_sha256: typeof f._text === 'string' ? crypto.createHash('sha256').update(f._text, 'utf8').digest('hex') : undefined, artifact_id: artifact.artifact_id, decoder: 'contract-result', derived: true }); } } catch (_) { /* a body that does not decode stays as the artifact */ } }
              // A name resolved over HTTPS never reaches the machine's DNS, so the answer is decoded here. Derived view: the body artifact is the evidence.
              if (raw.length <= 65536 && doh.isDoh(res.url, res.mimeType, res.headers)) { try { const answer = doh.decodeAnswer(raw, res.mimeType); if (answer) { let resolver = ''; try { resolver = new URL(res.url).hostname; } catch (_) { /* keep empty */ } record('dns-over-https-answer', { ...base, source_id: 'cdp.network', request_id: params.requestId, url: res.url, resolver, form: answer.form, rcode: answer.rcode, questions: answer.questions.slice(0, 8), answers: answer.answers.slice(0, 60), answer_count: answer.answers.length, artifact_id: artifact.artifact_id, decoder: 'doh', decoder_version: doh.DOH_DECODER_VERSION, derived: true }); } } catch (_) { /* a body that does not decode stays as the artifact */ } }
            } else { health.increment('cdp.network', 'response-bodies-oversized'); record('response-body-unavailable', { ...base, request_id: params.requestId, reason: 'body-over-50MiB-limit', byte_length: raw.length, body_status: 'truncated' }); }
          } else if (current) { health.increment('cdp.network', 'response-bodies-unavailable'); record('response-body-unavailable', { ...base, request_id: params.requestId, reason: 'CDP-body-read-failed-or-buffer-evicted', body_status: 'unavailable', url: res.url }); }
          });
        } else if (res) { health.increment('cdp.network', 'response-bodies-skipped-by-policy'); record('response-body-not-requested', { ...base, request_id: params.requestId, mime_type: res.mimeType, reason: 'capture-policy', body_status: 'not-requested', url: res.url }); }
        responses.delete(key);
        break;
      }
      case 'Network.loadingFailed': {
        const key = requestKey(params.requestId); const o = open.get(key); open.delete(key);
        health.increment('cdp.network', 'failed'); responses.delete(key);
        // response_started and bytes_received say how far the answer had come when the request ended
        record('network-failed', { ...base, request_id: params.requestId, error_text: params.errorText, blocked_reason: params.blockedReason, cors_error: params.corsErrorStatus?.corsError, canceled: params.canceled, resource_type: params.type, timestamp_browser: params.timestamp, response_started: o ? Boolean(o.response) : undefined, bytes_received: o && o.response ? o.received : undefined, encoded_bytes_received: o && o.response ? o.encoded : undefined });
        if (o && o.response && o.received > 0) bodySoon(() => keepPartial(o, 'aborted')); else dropStream(o);
        break;
      }
      case 'Network.requestServedFromCache': record('network-served-from-cache', { ...base, request_id: params.requestId }); break;
      case 'Network.webSocketCreated': webSocketUrls.set(requestKey(params.requestId), params.url); health.increment('cdp.transport', 'websockets'); record('websocket-open', { ...base, source_id: 'cdp.transport', request_id: params.requestId, url: params.url, initiator: params.initiator }); break;
      case 'Network.webSocketWillSendHandshakeRequest': record('websocket-handshake-request', { ...base, source_id: 'cdp.transport', request_id: params.requestId, url: webSocketUrls.get(requestKey(params.requestId)), headers: params.request?.headers, timestamp_browser: params.wallTime || params.timestamp }); break;
      case 'Network.webSocketHandshakeResponseReceived': record('websocket-handshake-response', { ...base, source_id: 'cdp.transport', request_id: params.requestId, url: webSocketUrls.get(requestKey(params.requestId)), status: params.response?.status, headers: params.response?.headers, timestamp_browser: params.timestamp }); break;
      case 'Network.webSocketFrameSent':
      case 'Network.webSocketFrameReceived': {
        const frame = params.response || {}; const payload = String(frame.payloadData || ''); const direction = method === 'Network.webSocketFrameSent' ? 'sent' : 'received';
        health.increment('cdp.transport', `frames-${direction}`);
        const saved = record(`websocket-frame-${direction}`, { ...base, source_id: 'cdp.transport', request_id: params.requestId, url: webSocketUrls.get(requestKey(params.requestId)), opcode: frame.opcode, mask: frame.mask, payload_encoding: frame.opcode === 2 ? 'cdp-binary-payload-representation' : 'utf8-text', payload_length: payload.length, payload_truncated: payload.length > MAX_WS_PAYLOAD, payload: payload.slice(0, MAX_WS_PAYLOAD), timestamp_browser: params.timestamp, /* When the frame was sent, on the wall clock: DevTools gives a frame only its monotonic time, and gives a request both, so the difference seen on the tab's latest request is added */ wall_time: wallOffset !== null && typeof params.timestamp === 'number' ? params.timestamp + wallOffset : undefined });
        if ((frame.opcode === 2 || frame.opcode === 1) && direction === 'sent' && payload) { let decs = []; try { decs = frame.opcode === 2 ? decodeBodies({ base64: payload }) : decodeBodies({ text: payload, textOnly: true }); } catch (_) { decs = []; } for (const dec of decs) { health.increment('decoder.body', dec.decoded ? 'frames-decoded' : 'frames-not-decoded'); record('websocket-frame-decoded', withFullText({ ...base, source_id: 'decoder.body', transport: 'websocket', direction, request_id: params.requestId, url: webSocketUrls.get(requestKey(params.requestId)), derived: true, raw_event_id: saved?.event_id, ...dec }, dec)); } }
        if (frame.opcode === 1) {
          const decoded = decodeDdp(payload);
          for (const message of decoded.messages) record('protocol-message', { ...base, source_id: 'decoder.ddp', request_id: params.requestId, transport: 'websocket', direction, derived: true, raw_event_id: saved?.event_id, decoder_version: DDP_DECODER_VERSION, timestamp_browser: params.timestamp, ...message });
          if (decoded.error) record('protocol-decode-error', { ...base, source_id: 'decoder.ddp', request_id: params.requestId, transport: 'websocket', direction, derived: true, raw_event_id: saved?.event_id, decoder_version: DDP_DECODER_VERSION, protocol: 'meteor-ddp', error: decoded.error });
          if (!decoded.messages.length) { const rpc = decodeJsonRpc(payload); for (const message of rpc.messages) { health.increment('decoder.jsonrpc', message.sensitive_method ? 'sensitive-calls' : 'calls'); record('protocol-message', { ...base, source_id: 'decoder.jsonrpc', request_id: params.requestId, transport: 'websocket', direction, url: webSocketUrls.get(requestKey(params.requestId)), derived: true, raw_event_id: saved?.event_id, decoder_version: JSONRPC_DECODER_VERSION, timestamp_browser: params.timestamp, ...message }); } if (rpc.error) record('protocol-decode-error', { ...base, source_id: 'decoder.jsonrpc', request_id: params.requestId, transport: 'websocket', direction, derived: true, raw_event_id: saved?.event_id, decoder_version: JSONRPC_DECODER_VERSION, protocol: 'json-rpc', error: rpc.error }); }
        }
        break;
      }
      case 'Network.webSocketFrameError': record('websocket-frame-error', { ...base, source_id: 'cdp.transport', request_id: params.requestId, error_message: params.errorMessage, timestamp_browser: params.timestamp }); break;
      case 'Network.webSocketClosed': record('websocket-closed', { ...base, source_id: 'cdp.transport', request_id: params.requestId, url: webSocketUrls.get(requestKey(params.requestId)), timestamp_browser: params.timestamp }); webSocketUrls.delete(requestKey(params.requestId)); break;
      case 'Network.eventSourceMessageReceived': health.increment('cdp.transport', 'eventsource-messages'); record('eventsource-message', { ...base, source_id: 'cdp.transport', request_id: params.requestId, event_name: params.eventName, sse_event_id: params.eventId, data_length: String(params.data || '').length, data: String(params.data || '').slice(0, MAX_WS_PAYLOAD), timestamp_browser: params.timestamp }); break;
      case 'Network.webTransportCreated': case 'Network.webTransportConnectionEstablished': case 'Network.webTransportClosed': health.increment('cdp.transport', 'webtransport'); record(method.replace('Network.', '').replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`), { ...base, source_id: 'cdp.transport', transport_id: params.transportId, url: params.url, initiator: params.initiator, timestamp_browser: params.timestamp }); break;
      case 'Page.frameNavigated': { const frame = params.frame || {}; health.increment('cdp.page', 'frame-navigations'); if (!frame.parentId && !sessionId) { let origin = ''; try { origin = new URL(frame.url || '').origin; } catch (_) { origin = ''; } mainFrameId = frame.id; if (lastMainOrigin !== null && origin !== lastMainOrigin && origin !== 'null') pendingWebAuthnRecreate = true; lastMainOrigin = origin; if (pendingWebAuthnRecreate) { pendingWebAuthnRecreate = false; webAuthnVerify = true; recreateWebAuthn(undefined, 'page-navigation').catch(() => {}); } } record('page-navigation', { ...base, source_id: 'cdp.page', frame_id: frame.id, parent_frame_id: frame.parentId, url: frame.url, security_origin: frame.securityOrigin, name: frame.name, mime_type: frame.mimeType, navigation_type: params.type, reason: frame.unreachableUrl ? 'unreachable' : 'navigation', unreachable_url: frame.unreachableUrl }); break; }
      case 'Page.frameAttached': record('frame-attached', { ...base, source_id: 'cdp.page', frame_id: params.frameId, parent_frame_id: params.parentFrameId, stack: params.stack ? { call_frames: (params.stack.callFrames || []).slice(0, 5) } : undefined }); break;
      case 'Page.frameDetached': record('frame-detached', { ...base, source_id: 'cdp.page', frame_id: params.frameId, reason: params.reason }); break;
      case 'Page.frameRequestedNavigation': if (ctx.onNavigationRequested && !sessionId && (!mainFrameId || params.frameId === mainFrameId)) { try { ctx.onNavigationRequested({ tabId, url: params.url, reason: params.reason }); } catch (_) { /* best effort */ } } record('frame-requested-navigation', { ...base, source_id: 'cdp.page', frame_id: params.frameId, url: params.url, reason: params.reason, disposition: params.disposition }); break;
      case 'Page.windowOpen': record('page-window-open', { ...base, source_id: 'cdp.page', url: params.url, window_name: params.windowName, window_features: params.windowFeatures, user_gesture: params.userGesture }); break;
      case 'Page.javascriptDialogOpening': health.increment('cdp.page', 'dialogs'); openDialog = { dialog_type: params.type, message: String(params.message || '').slice(0, 2000), session: sessionId || null, opened_ms: Date.now() }; record('javascript-dialog', { ...base, source_id: 'cdp.page', dialog_type: params.type, message: params.message, default_prompt: params.defaultPrompt, has_browser_handler: params.hasBrowserHandler, url: params.url }); break;
      case 'Page.javascriptDialogClosed': openDialog = null; record('javascript-dialog-closed', { ...base, source_id: 'cdp.page', result: params.result, user_input: params.userInput === '' ? '' : params.userInput ? '[input-present]' : undefined }); break;
      case 'Page.downloadWillBegin': record('download-will-begin', { ...base, source_id: 'cdp.page', guid: params.guid, url: params.url, suggested_filename: params.suggestedFilename, frame_id: params.frameId }); break;
      case 'Page.fileChooserOpened': health.increment('cdp.page', 'file-choosers'); record('file-chooser-opened', { ...base, source_id: 'cdp.page', frame_id: params.frameId, mode: params.mode, backend_node_id: params.backendNodeId, selection_status: 'chooser-opened', submitted_body_status: 'not-applicable-yet' }); break;
      case 'Network.requestWillBeSentExtraInfo': { { const h = params.headers || {}; const keys = Object.keys(h); const lenKey = keys.find((k) => k.toLowerCase() === 'content-length'); const teKey = keys.find((k) => k.toLowerCase() === 'transfer-encoding'); const modeKey = keys.find((k) => k.toLowerCase() === 'sec-fetch-mode'); const both = streamedHalf(requestKey(params.requestId), { sent: { length: lenKey ? String(h[lenKey]) : null, chunked: Boolean(teKey && /chunked/i.test(String(h[teKey]))), mode: modeKey ? String(h[modeKey]) : '' } }); if (both && both.req.bodyless && both.sent.length === null && /^(cors|same-origin)$/.test(both.sent.mode)) { health.increment('cdp.network', 'request-bodies-streamed'); record('request-body-streamed', { ...base, source_id: 'cdp.network', request_id: params.requestId, url: both.req.url, method: both.req.method, transfer_encoding_chunked: both.sent.chunked || undefined, note: 'Sent with no content-length and no body reported by DevTools: the body was given to fetch as a stream, which DevTools does not report. The request left with a body the recorder could not read; what it carried is not in the case.' }); } } const cookies = (params.associatedCookies || []).map((ac) => ({ name: ac.cookie?.name, domain: ac.cookie?.domain, path: ac.cookie?.path, secure: ac.cookie?.secure, http_only: ac.cookie?.httpOnly, same_site: ac.cookie?.sameSite, session: ac.cookie?.session, value_length: String(ac.cookie?.value || '').length, blocked_reasons: ac.blockedReasons || [], exemption_reason: ac.exemptionReason })); const hdr = params.headers || {}; const cookieHeader = Object.keys(hdr).filter((k) => k.toLowerCase() === 'cookie').map((k) => hdr[k]).join('; '); if (cookies.length || cookieHeader) { health.increment('cookies', 'request-cookie-sets'); record('network-request-cookies', { ...base, source_id: 'cdp.network', request_id: params.requestId, cookies, sent: cookies.filter((c) => !c.blocked_reasons.length).map((c) => c.name), blocked: cookies.filter((c) => c.blocked_reasons.length).map((c) => ({ name: c.name, reasons: c.blocked_reasons })), cookie_header_length: cookieHeader.length, extra_headers: hdr, site_has_cookie_in_other_partition: params.siteHasCookieInOtherPartition }); } break; }
      case 'Network.responseReceivedExtraInfo': { const hdr = params.headers || {}; const setCookie = Object.keys(hdr).filter((k) => k.toLowerCase() === 'set-cookie').map((k) => hdr[k]).join('\n'); const blocked = (params.blockedCookies || []).map((b) => ({ line: String(b.cookieLine || '').slice(0, 500), reasons: b.blockedReasons || [], name: b.cookie?.name })); if (setCookie || blocked.length) { health.increment('cookies', 'response-set-cookie'); record('network-response-cookies', { ...base, source_id: 'cdp.network', request_id: params.requestId, set_cookie_lines: setCookie ? setCookie.split('\n').map((l) => l.slice(0, 500)) : [], blocked, extra_headers: hdr, status_code: params.statusCode, cookie_partition_key: params.cookiePartitionKey }); } break; }
      // After a cross-origin navigation the authenticator is rebuilt at commit; once the document has parsed, confirm it survived the frame-host swap and rebuild again if not (without the Runtime domain there is no executionContextCreated to wait for).
      case 'Page.lifecycleEvent': { if (!sessionId && webAuthnVerify && (params.name === 'DOMContentLoaded' || params.name === 'load') && (!mainFrameId || params.frameId === mainFrameId)) { webAuthnVerify = false; (async () => { const id = authenticators.get('page'); const ok = id ? await send('WebAuthn.getCredentials', { authenticatorId: id }) : null; if (!ok) await recreateWebAuthn(undefined, 'page-navigation-verify'); })().catch(() => {}); } break; }
      case 'Runtime.executionContextCreated': { if (!sessionId && pendingWebAuthnRecreate && params.context?.auxData?.isDefault && (!mainFrameId || params.context.auxData.frameId === mainFrameId)) { pendingWebAuthnRecreate = false; recreateWebAuthn(undefined, 'page-navigation').catch(() => {}); } const t = sessionId ? targetSessions.get(sessionId) : null; if (t && /^(service_worker|shared_worker)$/.test(t.type || '')) { const st = workerHooks.get(sessionId); const cid = params.context?.id; if (st && st.queuedFirst) { st.queuedFirst = false; st.contexts.add(cid); } else if (!st || !st.contexts.has(cid)) installWorkerHooks(sessionId, t, false, cid); } break; }
      case 'WebAuthn.credentialAdded': case 'WebAuthn.credentialAsserted': { const c = params.credential || {}; if (method === 'WebAuthn.credentialAdded' && c.credentialId && !mintedCredentials.some((m) => m.credentialId === c.credentialId)) mintedCredentials.push({ ...c }); record(method === 'WebAuthn.credentialAdded' ? 'passkey-credential-created' : 'passkey-credential-asserted', { ...base, authenticator_id: params.authenticatorId, credential_id_b64: c.credentialId, rp_id: c.rpId, resident: Boolean(c.isResidentCredential), user_handle_b64: c.userHandle, sign_count: c.signCount, backup_eligibility: c.backupEligibility, backup_state: c.backupState, user_name: c.userName, user_display_name: c.userDisplayName, simulated: 'virtual-authenticator', note: 'minted by the recorder-owned virtual authenticator; the private key is never journaled' }); break; }
      case 'Runtime.bindingCalled': { if (!sessionId || params.name !== swBinding || !workerHooks.has(sessionId)) break; let payload = {}; try { payload = JSON.parse(params.payload || '{}'); } catch (_) { payload = { type: 'unparseable' }; } const { type: swType, ...swData } = payload; if (swType === 'crypto-probe') { onWorkerCryptoProbe(sessionId, swData); break; } if ((targetSessions.get(sessionId) || {}).type === 'worker') break; record('service-worker-event', { ...base, source_id: 'worker.hooks', worker_event: String(swType || 'unknown').slice(0, 60), ...swData }); break; }
      case 'Runtime.consoleAPICalled': {
        const first = (params.args || [])[0]; const second = (params.args || [])[1];
        health.increment('cdp.console', 'console-calls'); record('console', { ...base, source_id: 'cdp.console', level: params.type, args: (params.args || []).map(remoteValue), stack_trace: params.stackTrace ? { call_frames: (params.stackTrace.callFrames || []).slice(0, 10) } : undefined, execution_context_id: params.executionContextId, timestamp_browser: params.timestamp }); break; }
      case 'Runtime.exceptionThrown': health.increment('cdp.console', 'exceptions'); record('page-exception', { ...base, source_id: 'cdp.console', text: params.exceptionDetails?.text, url: params.exceptionDetails?.url, line_number: params.exceptionDetails?.lineNumber, column_number: params.exceptionDetails?.columnNumber, exception: remoteValue(params.exceptionDetails?.exception), timestamp_browser: params.timestamp }); break;
      case 'Log.entryAdded': health.increment('cdp.console', 'log-entries'); record('console-log-entry', { ...base, source_id: 'cdp.console', level: params.entry?.level, text: params.entry?.text, url: params.entry?.url, line_number: params.entry?.lineNumber, source: params.entry?.source, network_request_id: params.entry?.networkRequestId, timestamp_browser: params.entry?.timestamp }); break;
      default: break;
    }
  };
  // Serialize message handling per debugger so awaits (post data, bodies) cannot reorder a request's events.
  let chain = Promise.resolve();
  // A new target arrives paused (waitForDebuggerOnStart) so its first requests are journaled. It is released exactly once: workers at
  // once, before any setup; frames as soon as their recording is on; and always within ATTACH_HOLD_MAX_MS, whatever happens.
  const ATTACH_HOLD_MAX_MS = Number(process.env.FWR_ATTACH_HOLD_MAX_MS || 3000);
  const released = new Set();
  const release = (sessionId, info, reason) => {
    if (!sessionId || released.has(sessionId)) return; released.add(sessionId);
    send('Runtime.runIfWaitingForDebugger', {}, sessionId); armWorkerGuard(sessionId);
    if (reason && getCase()) record('related-target-released', { tab_id: tabId, window_id: windowId, target_session_id: sessionId, target_id: info?.targetId, target_type: info?.type, reason, hold_limit_ms: ATTACH_HOLD_MAX_MS });
  };
  const attachNow = async (method, params, sessionId) => {
    const info = params.targetInfo || {}; const child = params.sessionId;
    if (!params.waitingForDebugger) { if (getCase() && info.type === 'worker' && child) installWorkerHooks(child, info, false); chain = chain.then(() => onMessage(null, method, params, sessionId)).catch((error) => { if (getCase()) record('capture-source-error', { tab_id: tabId, window_id: windowId, source: method, message: error.message }); }); return; }
    if (/^(service_worker|shared_worker)$/.test(info.type || '') || !getCase()) { if (getCase() && /^(service_worker|shared_worker)$/.test(info.type || '') && claimWorker(info)) installWorkerHooks(child, info, true); release(child, info); }
    if (getCase() && info.type === 'worker') installWorkerHooks(child, info, true);
    const guard = setTimeout(() => release(child, info, 'setup-slower-than-hold-limit: released before recording was fully on'), ATTACH_HOLD_MAX_MS); guard.unref?.();
    try { await onMessage(null, method, params, sessionId); } catch (error) { if (getCase()) record('capture-source-error', { tab_id: tabId, window_id: windowId, source: method, message: error.message }); } finally { clearTimeout(guard); release(child, info); }
  };
  const queued = (event, method, params, sessionId) => { if (method === 'Target.detachedFromTarget' && params && params.sessionId) detachedSessions.add(params.sessionId); if (method === 'Target.attachedToTarget') { attachNow(method, params, sessionId); return; } if (method === 'Debugger.paused' && sessionId && workerHooks.has(sessionId)) { onWorkerPaused(sessionId, params); return; } if (method === 'Debugger.scriptParsed') { if (pageDebugSessions.has(sessionId || '')) onScriptParsed(params, sessionId); return; } if (method === 'Network.requestWillBeSent' || method === 'Network.webSocketFrameSent') rpcSeen(method, params); if (method === 'Debugger.paused' && pageDebugSessions.has(sessionId || '')) { send('Debugger.resume', {}, sessionId); return; } /* A page is never left paused */ chain = chain.then(() => onMessage(event, method, params, sessionId)).catch((error) => { if (getCase()) record('capture-source-error', { tab_id: tabId, window_id: windowId, source: method, message: error.message }); }); };
  dbg.on('message', queued);
  // Page console without the Runtime domain: every frame's console output, uncaught errors included, arrives from the WebContents.
  const LEVELS = ['debug', 'info', 'warning', 'error'];
  const onConsole = (event) => { if (!getCase()) return; const e = event && typeof event === 'object' && 'message' in event ? event : {}; const lv = typeof e.level === 'number' ? (LEVELS[e.level] || String(e.level)) : String(e.level || 'log'); let frameUrl; try { frameUrl = e.frame && e.frame.url; } catch (_) { frameUrl = undefined; } health.increment('cdp.console', 'console-calls'); let inIframe = false; try { inIframe = Boolean(e.frame && contents.mainFrame && e.frame.frameTreeNodeId !== contents.mainFrame.frameTreeNodeId); } catch (_) { inIframe = false; } record('console', { tab_id: tabId, window_id: windowId, page_url: pageUrl(), target_type: inIframe ? 'iframe' : 'page', source_id: 'webcontents.console', level: lv, text: String(e.message || '').slice(0, 4000), url: e.sourceId || undefined, line_number: e.lineNumber, frame_url: frameUrl && frameUrl !== pageUrl() ? frameUrl : undefined, uncaught: /^Uncaught /.test(String(e.message || '')) || undefined }); };
  contents.on('console-message', onConsole);
  dbg.once('detach', (_event, reason) => { record('debugger-detached', { tab_id: tabId, window_id: windowId, reason }); });
  await enableTarget(undefined, { type: 'page', targetId: String(contents.id) });
  if (health.entry('cdp.network')?.status !== 'captured') { try { health.setSource('cdp.network', 'captured', 'network-domain-enabled-on-page-targets'); } catch (_) { /* dropped observations keep the source partial */ } }
  await send('Page.enable');
  await send('Page.setLifecycleEventsEnabled', { enabled: true });
  let early = await send('Page.addScriptToEvaluateOnNewDocument', { source: hookSourceFor(hookNonce, hookConfig), runImmediately: true });
  // Switch the presented identity for this tab: every live target now, and the hooks of every document to come.
  let switching = null;
  const setProfile = (next) => { switching = (switching || Promise.resolve()).then(async () => { profile = next; hookConfig = buildHookConfig(); await applyIdentity(undefined, 'page'); /* identity first: requests the page makes right after a navigation must already carry it */ for (const [sid, t] of [...targetSessions]) { if (sid === 'page' || !targetSessions.has(sid)) continue; await applyIdentity(sid, t?.type || ''); } const previous = early?.identifier; early = await send('Page.addScriptToEvaluateOnNewDocument', { source: hookSourceFor(hookNonce, hookConfig), runImmediately: true }); if (previous) await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: previous }); }); return switching; };
  record(early ? 'main-world-hooks-scheduled' : 'main-world-hook-error', { tab_id: tabId, window_id: windowId, mechanism: 'Page.addScriptToEvaluateOnNewDocument', identifier: early?.identifier, hook_script_name: hookScriptName || undefined, message: early ? undefined : 'could not schedule hooks before page scripts' });
  await send('Page.setInterceptFileChooserDialog', { enabled: false });
  await send('DOM.enable');
  await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter: [{ type: 'worker', exclude: false }, { type: 'shared_worker', exclude: false }, { type: 'service_worker', exclude: false }, { type: 'iframe', exclude: false }] });
  await applyGeolocation(undefined, 'page');
  await applyWebAuthn(undefined, 'page');
  await applyIdentity(undefined, 'page'); // timezone and locale are part of the identity: emulated profiles set them, a native one leaves the engine alone
  // Desktop profiles render at the real tab size (width/height 0 = no size override): forcing 1440x900 into a smaller tab
  // left the bottom of every page unreachable by scrolling. Mobile profiles keep the device size they emulate.
  if (profile?.viewport) { const v = profile.viewport; await send('Emulation.setDeviceMetricsOverride', { width: v.mobile ? v.width : 0, height: v.mobile ? v.height : 0, deviceScaleFactor: v.deviceScaleFactor || 1, mobile: Boolean(v.mobile) }); if (v.touch) await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }); }
  record('debugger-attached', { tab_id: tabId, window_id: windowId, web_contents_id: contents.id, protocol_version: '1.3' });
  // v = null clears the override (the page takes the size of the tab). scale fits a viewport larger than the tab into it, as DevTools does.
  let baseProfile = null; // the Visit as profile, kept while a device preset presents another User-Agent
  const setViewport = async (v) => {
    const wantsUa = Boolean(v && v.userAgent);
    if (wantsUa) { if (!baseProfile) baseProfile = profile; await setProfile({ ...baseProfile, userAgent: v.userAgent, platform: v.platform || baseProfile.platform, navigatorPlatform: v.navigatorPlatform || undefined }); }
    else if (baseProfile) { const back = baseProfile; baseProfile = null; await setProfile(back); }
    if (!v) { const pv = (baseProfile || profile)?.viewport; /* as at the start of the session */ if (pv) await send('Emulation.setDeviceMetricsOverride', { width: pv.mobile ? pv.width : 0, height: pv.mobile ? pv.height : 0, deviceScaleFactor: pv.deviceScaleFactor || 1, mobile: Boolean(pv.mobile) }); else await send('Emulation.clearDeviceMetricsOverride', {}); await send('Emulation.setTouchEmulationEnabled', pv && pv.touch ? { enabled: true, maxTouchPoints: 5 } : { enabled: false }); return; } await send('Emulation.setDeviceMetricsOverride', { width: Math.round(v.width), height: Math.round(v.height), deviceScaleFactor: Number(v.deviceScaleFactor) || 1, mobile: Boolean(v.mobile), scale: Number(v.scale) > 0 ? Number(v.scale) : 1, screenWidth: Math.round(v.width), screenHeight: Math.round(v.height) }); await send('Emulation.setTouchEmulationEnabled', v.touch ? { enabled: true, maxTouchPoints: 5 } : { enabled: false }); };
  const setSessionProfile = (next) => { if (baseProfile) { baseProfile = next; return Promise.resolve(); } return setProfile(next); };
  return { attached: true, openDialog: () => (openDialog ? { dialog_type: openDialog.dialog_type, message: openDialog.message } : null), closeDialog, setProfile: setSessionProfile, setViewport, watchRunTimeCode: (reason) => startCodeWatch(reason), flushOpen: () => new Promise((resolve) => { chain = chain.then(flushOpen).catch(() => {}).then(drainBodies).catch(() => {}).then(resolve); }), detach() { try { dbg.off('message', queued); } catch (_) { /* ignore */ } try { contents.off('console-message', onConsole); } catch (_) { /* ignore */ } try { if (dbg.isAttached()) dbg.detach(); } catch (_) { /* ignore */ } } };
}

module.exports = { acceptLanguageFor, attachInstrumentation, shouldStoreBody, addressSpace, uaMetadata };
