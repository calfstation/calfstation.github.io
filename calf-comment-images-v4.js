/* CALF STATION · Native skin matched comments/guestbook image attachment V4 PRIVATE R2 TEST.
 * Install with a 2-line config and this script at the END of your current skin.html; existing style.css is untouched.
 * The script keeps images in memory while composing and lets the original Tistory React handler submit on [등록].
 * R2 always stores PRIVATE photos. Public comments expose per-image read-capabilities.
 * Secret comments store ONLY opaque IDs; author keeps token in localStorage, owner can unlock using admin viewing key.
 */
(function () {
  'use strict';
  if (window.__CALF_COMMENT_PHOTOS_V4__) return;
  if (!/^\/(?:guestbook\/?|(?:[1-9][0-9]{0,7})\/?|entry\/)/i.test(location.pathname) &&
      !['tt-body-page','tt-body-guestbook'].includes(document.body && document.body.id)) return;
  window.__CALF_COMMENT_PHOTOS_V4__ = true;

  const opts=window.CALF_COMMENT_PHOTOS || {};
  const apiBase=String(opts.apiBase||'').replace(/\/+$/,'');
  const siteKey=String(opts.siteKey||'');
  const demoMode=opts.demoMode === true && (location.protocol==='file:' || location.hostname==='localhost' || location.hostname==='127.0.0.1' || location.protocol==='about:');
  const MAX_FILES=3, MAX_FILE_BYTES=5*1024*1024;
  const ID_RE=/^[a-f0-9]{32}\.(?:png|jpg|webp)$/;
  const KEY_RE=/^[a-f0-9]{64}$/;
  const PUB_RE=/\[\[CALF_IMG:v2:([a-f0-9]{32}\.(?:png|jpg|webp)):([a-f0-9]{64})\]\]/g;
  const PRIV_RE=/\[\[CALF_PRIV_IMG:v1:([a-f0-9]{32}\.(?:png|jpg|webp))\]\]/g;
  const ownedKey='calf-comment-image-keys-v4';
  const adminKey='calf-comment-image-admin-v4';
  const ownedImages=loadOwned();
  const imagePromiseCache=new Map();
  function loadOwned(){
    try {const raw=JSON.parse(localStorage.getItem(ownedKey)||'{}');return raw&&typeof raw==='object'?raw:{};}catch(_){return {};}
  }
  function saveOwned(){
    try {const values=Object.entries(ownedImages).filter(([id,token])=>ID_RE.test(id)&&KEY_RE.test(token)).slice(-250);localStorage.setItem(ownedKey,JSON.stringify(Object.fromEntries(values)));}catch(_){}
  }
  function remember(items){items.forEach(item=>{ownedImages[item.id]=item.token;});saveOwned();}
  function adminToken(){try{return sessionStorage.getItem(adminKey)||'';}catch(_){return '';}}
  function saveAdminToken(token){try{sessionStorage.setItem(adminKey,token);}catch(_){}}

  const states=new WeakMap();
  const demoUrls=new Map();
  let queuedScan=false, turnstileLoader=null;

  const CSS=`
  /* V4: Only the optional attachment controls. Native Tistory React input, existing buttons,
     page header, avatars, comments, colors, and page layout remain owned by the current skin. */
  .calf-cphoto-tools{display:inline-flex;align-items:center;gap:7px;flex:0 0 auto;margin-right:auto;box-sizing:border-box}
  .calf-cphoto-tools[hidden],.calf-cphoto-details[hidden],.calf-cphoto-tools [hidden]{display:none!important}
  .calf-cphoto-tools .calf-cphoto-pick{display:inline-flex!important;align-items:center!important;justify-content:center!important;gap:6px!important;min-height:33px!important;padding:6px 11px!important;white-space:nowrap!important;font-family:var(--community-font,inherit)!important;font-size:13px!important;font-weight:700!important;line-height:1.3!important;color:#fff!important;background:var(--red,#b22222)!important;border:2px solid var(--gold,#d4af37)!important;border-radius:6px!important;box-shadow:0 2px 0 var(--red-dark,#8f1616)!important}
  .calf-cphoto-tools .calf-cphoto-pick:hover,.calf-cphoto-tools .calf-cphoto-pick:focus-visible{background:var(--red-dark,#8f1616)!important}
  .calf-cphoto-tools .calf-cphoto-pick:disabled{opacity:.55!important;cursor:wait!important}
  .calf-cphoto-pick svg{display:block;width:16px;height:16px;flex:none;stroke:currentColor;fill:none;stroke-width:1.9;stroke-linejoin:round;stroke-linecap:round}
  .calf-cphoto-details{display:block;box-sizing:border-box;width:100%;min-width:0;padding:7px 0 5px;margin:4px 0 1px;color:var(--ink,#3a1f0b);font-family:var(--community-font,inherit);font-size:12px;line-height:1.55}
  .calf-cphoto-status{min-height:18px;margin:3px 0 0;color:var(--muted,#9a4b42);font-size:11px;overflow-wrap:anywhere}
  .calf-cphoto-status[data-error="true"]{color:var(--red,#b22222);font-weight:700}
  .calf-cphoto-status:empty{display:none}
  .calf-cphoto-queue{display:flex;flex-wrap:wrap;gap:8px;margin:3px 0 5px;padding:0}
  .calf-cphoto-thumb{position:relative;width:76px;min-width:0;margin:0;padding:2px;background:#17100d;border:2px solid var(--red,#b22222);box-shadow:3px 3px 0 var(--gold,#d4af37)}
  .calf-cphoto-thumb img{display:block;width:68px;max-width:100%;height:53px;object-fit:contain;background:#17100d;image-rendering:pixelated;border:0!important;box-shadow:none!important}
  .calf-cphoto-thumb small{display:block;width:100%;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#fff8e2;font:10px/1.3 sans-serif;padding-top:2px}
  .calf-cphoto-thumb button{position:absolute;top:1px;right:1px;display:flex;align-items:center;justify-content:center;width:20px!important;min-height:20px!important;height:20px!important;padding:0!important;border:1px solid var(--gold,#d4af37)!important;border-radius:3px!important;background:var(--red,#b22222)!important;color:white!important;font-size:14px!important;line-height:1!important}
  .calf-cphoto-thumb.is-done{border-color:var(--gold,#d4af37)}
  .calf-cphoto-thumb.is-done small{color:#fff7ce}
  .calf-cphoto-detail-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:4px 0}
  .calf-cphoto-detail-actions button{min-height:28px!important;padding:4px 8px!important;border:2px solid var(--gold,#d4af37)!important;border-radius:5px!important;background:var(--red,#b22222)!important;color:#fff!important;font-size:11px!important}
  .calf-cphoto-detail-actions [hidden]{display:none!important}
  .calf-cphoto-turnstile:not(:empty){margin:6px 0}
  .calf-cphoto-privacy{display:block;margin:4px 0 0;color:var(--muted,#9a4b42);font-size:10px;line-height:1.5}
  .calf-cphoto-rendered{display:flex;flex-wrap:wrap;gap:9px;margin:10px 0 14px}
  .calf-cphoto-rendered a{display:block;position:relative;width:min(190px,47%);padding:2px;border:2px solid var(--red,#b22222);box-shadow:4px 4px 0 var(--gold,#d4af37);background:#17100d;cursor:zoom-in}
  .calf-cphoto-rendered img{display:block;width:100%;height:135px;object-fit:contain;image-rendering:pixelated;background:#17100d;border:0!important;box-shadow:none!important}
  .calf-cphoto-rendered a:focus-visible{outline:3px solid var(--gold,#d4af37);outline-offset:3px}
  .calf-cphoto-lightbox{position:fixed;inset:0;z-index:2147483000;background:rgba(0,0,0,.93);display:flex;align-items:center;justify-content:center;padding:56px 20px 28px}
  .calf-cphoto-lightbox[hidden]{display:none!important}
  .calf-cphoto-lightbox img{max-width:98%;max-height:94%;object-fit:contain;image-rendering:pixelated}
  .calf-cphoto-lightbox button{position:absolute;top:12px;right:13px;background:var(--red,#b22222);border:2px solid var(--gold,#d4af37);border-radius:6px;color:#fff;padding:8px 14px;font-weight:900;cursor:pointer}
  /* V4: on-click native submit bridge. Never paint [[CALF_IMG:...]] in the compose box. */
  .calf-cphoto-commit-root{position:relative!important}
  .calf-cphoto-submitting .tt-cmt,.calf-cphoto-submitting textarea{opacity:0!important;caret-color:transparent!important}
  .calf-cphoto-submit-veil{position:absolute;z-index:8;pointer-events:none;box-sizing:border-box;overflow:hidden;white-space:pre-wrap;overflow-wrap:anywhere;color:var(--ink,#3a1f0b);background:var(--paper,#fffdf8);font-family:var(--community-font,inherit);font-size:inherit;line-height:inherit;padding:0}
  .calf-cphoto-submit-veil .calf-cphoto-sending-label{display:block;margin-top:5px;color:var(--muted,#9a4b42);font-size:11px;font-weight:700}
  .calf-cphoto-commit-root:has(.calf-cphoto-submit-veil) .tt-cmt{pointer-events:none}
  .calf-cphoto-rendered .calf-cphoto-private-locked{display:inline-flex;align-items:center;justify-content:center;gap:5px;flex-direction:column;width:min(190px,47%);min-height:108px;box-sizing:border-box;margin:0;padding:12px 8px;color:var(--ink,#3a1f0b);background:var(--cream,#f8f4e6);border:2px dashed var(--gold,#d4af37);font-size:12px;text-align:center}
  .calf-cphoto-rendered .calf-cphoto-private-locked button{font-size:11px!important;line-height:1.2!important;padding:6px!important;background:var(--red,#b22222)!important;color:#fff!important;border:2px solid var(--gold,#d4af37)!important}
  .calf-cphoto-private-locked[hidden]{display:none!important}
  .calf-cphoto-copy-key{margin-top:5px!important;min-height:28px!important;max-width:100%;padding:3px 8px!important;border:2px solid var(--gold,#d4af37)!important;background:var(--red,#b22222)!important;color:#fff!important;font-size:11px!important}
  @media(max-width:520px){.calf-cphoto-tools{gap:4px}.calf-cphoto-tools .calf-cphoto-pick{padding:5px 8px!important;font-size:12px!important;min-height:31px!important}.calf-cphoto-details{padding:6px 0}.calf-cphoto-rendered a{width:min(155px,47%)}.calf-cphoto-rendered img{height:115px}}
  `;
  const style=document.createElement('style');style.id='calf-comment-photo-style-v4';style.textContent=CSS;document.head.appendChild(style);

  function setStatus(state,text,isError=false){
    state.status.textContent=text;
    state.status.dataset.error=isError?'true':'false';
    if(state.details)state.details.hidden=!(text || state.busy || state.queue.length || state.uploaded.length);
  }
  function isSecret(area){
    // Tistory React has changed its secret toggle between builds. Check only
    // explicit checked/selected states; never infer secret from the presence of a lock icon.
    const scope=area.closest('form')||area;
    for(const el of scope.querySelectorAll('input[type="checkbox"],input[type="hidden"]')){
      const key=[el.name,el.id,el.getAttribute('aria-label')].join(' ').toLowerCase();
      if(!/(secret|private|비밀)/.test(key))continue;
      if(el.type==='checkbox'&&el.checked)return true;
      if(el.type==='hidden'&&/^(true|1|secret|private)$/.test(String(el.value).toLowerCase()))return true;
    }
    for(const el of scope.querySelectorAll('button,[role="switch"],[role="checkbox"]')){
      const key=[el.getAttribute('aria-label'),el.getAttribute('title'),el.textContent].join(' ');
      if(!/(비밀|secret|private)/i.test(key))continue;
      if(el.getAttribute('aria-pressed')==='true'||el.getAttribute('aria-checked')==='true'||el.classList.contains('on')||el.classList.contains('is-active'))return true;
    }
    return false;
  }
  function readEditorText(editor){ return editor.matches('textarea')?editor.value:editor.innerText; }
  function marker(item,secret){ return secret ? '[[CALF_PRIV_IMG:v1:'+item.id+']]' : '[[CALF_IMG:v2:'+item.id+':'+item.token+']]'; }
  function addToEditor(editor, items,secret){
    if(!editor.isConnected) return false;
    const extra=' '+items.map(item=>marker(item,secret)).join(' ')+' ';
    editor.focus({preventScroll:true});
    if(editor.matches('textarea')){
      const setter=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;
      const start=Number.isInteger(editor.selectionStart)?editor.selectionStart:editor.value.length;
      const end=Number.isInteger(editor.selectionEnd)?editor.selectionEnd:start;
      setter.call(editor,editor.value.slice(0,start)+extra+editor.value.slice(end));
      editor.dispatchEvent(new Event('input',{bubbles:true}));
      return items.every(item=>editor.value.includes(marker(item,secret)));
    }
    // Use the browser editing command first: Tistory's React contenteditable relies on input events.
    const range=document.createRange();range.selectNodeContents(editor);range.collapse(false);
    const sel=window.getSelection();sel.removeAllRanges();sel.addRange(range);
    let inserted=false;
    try { inserted=document.execCommand('insertText',false,extra); }catch(_){}
    if(!inserted){
      const textNode=document.createTextNode(extra);
      range.insertNode(textNode);
      range.setStartAfter(textNode);range.collapse(true);
      sel.removeAllRanges();sel.addRange(range);
    }
    editor.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:extra}));
    return items.every(item=>readEditorText(editor).includes(marker(item,secret)));
  }
  async function normalizeImage(file){
    if(!['image/png','image/jpeg','image/webp'].includes(file.type) || file.size > MAX_FILE_BYTES || file.size === 0) throw Error('PNG/JPG/WebP 사진만 5MB 이하로 선택해 주세요.');
    let bitmap;
    try {bitmap=await createImageBitmap(file);}catch(_){throw Error('이미지 파일을 열 수 없습니다.');}
    const maxDim=1920;
    const s=Math.min(1,maxDim/bitmap.width,maxDim/bitmap.height);
    const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(bitmap.width*s));canvas.height=Math.max(1,Math.round(bitmap.height*s));
    const ctx=canvas.getContext('2d');
    ctx.imageSmoothingEnabled=false;ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close();
    const mime=file.type==='image/png'?'image/png':file.type;
    const output=await new Promise(resolve=>canvas.toBlob(resolve,mime,mime==='image/png'?undefined:0.88));
    canvas.width=canvas.height=0;
    if(!output||output.size>MAX_FILE_BYTES) throw Error('이미지 변환 후에도 5MB를 초과했습니다. 사진을 줄여서 다시 선택해 주세요.');
    const name='calf-photo.'+(mime==='image/jpeg'?'jpg':mime==='image/webp'?'webp':'png');
    return new File([output],name,{type:mime});
  }
  function loadTurnstile(){
    if(window.turnstile) return Promise.resolve(window.turnstile);
    if(turnstileLoader) return turnstileLoader;
    turnstileLoader=new Promise((resolve,reject)=>{
      const script=document.createElement('script');script.async=true;script.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.onload=()=>{
        if(window.turnstile)resolve(window.turnstile); else reject(Error('보안 인증 모듈을 시작하지 못했습니다.'));
      };
      script.onerror=()=>reject(Error('보안 인증 모듈을 가져오지 못했습니다.'));
      document.head.appendChild(script);
    }).catch(e=>{turnstileLoader=null;throw e;});
    return turnstileLoader;
  }
  async function getTurnstileToken(state){
    if(!siteKey || siteKey.includes('여기에'))throw Error('Turnstile 사이트 키가 아직 설정되지 않았습니다.');
    const t=await loadTurnstile();
    state.challenge.replaceChildren();
    return new Promise((resolve,reject)=>{
      let settled=false,widgetId=null;
      const finish=(err,token)=>{
        if(settled)return;settled=true;
        if(err){try{t.remove(widgetId);}catch(_){}state.challenge.replaceChildren();reject(err);} else resolve({token,cleanup:()=>{try{t.remove(widgetId);}catch(_){}state.challenge.replaceChildren();}});
      };
      try{
        widgetId=t.render(state.challenge,{sitekey:siteKey,theme:'auto',action:'calf_comment_upload',callback:token=>finish(null,token),'error-callback':()=>finish(Error('자동 업로드 방지 인증에 실패했습니다.')),'expired-callback':()=>finish(Error('인증 시간이 만료됐습니다. 다시 시도해 주세요.'))});
      }catch(e){finish(e);}
    });
  }
  function validImage(item){return item && ID_RE.test(item.id) && KEY_RE.test(item.token);}
  async function authorizedImageBlob(id,token){
    if(!ID_RE.test(id)||!KEY_RE.test(token))throw Error('열람 코드가 올바르지 않습니다.');
    const key=id+':'+token;
    if(imagePromiseCache.has(key))return imagePromiseCache.get(key);
    const promise=(async()=>{
      if(demoMode && demoUrls.has(id))return demoUrls.get(id);
      const res=await fetch(apiBase+'/i/'+id,{method:'GET',mode:'cors',credentials:'omit',cache:'no-store',
        headers:{Authorization:'Bearer '+token}});
      if(!res.ok)throw Error('사진을 열람할 권한이 없거나 이미 삭제됐습니다.');
      const blob=await res.blob();
      if(!blob.type.startsWith('image/'))throw Error('이미지 서버 응답이 잘못됐습니다.');
      return URL.createObjectURL(blob);
    })().catch(error=>{imagePromiseCache.delete(key);throw error;});
    imagePromiseCache.set(key,promise);
    // Bounded memory use; oldest object URL may be revoked at pagehide only.
    if(imagePromiseCache.size>64){const first=imagePromiseCache.keys().next().value;if(first!==key)imagePromiseCache.delete(first);}
    return promise;
  }
  window.addEventListener('pagehide',()=>{for(const p of imagePromiseCache.values())p.then(u=>{if(u.startsWith('blob:'))URL.revokeObjectURL(u);}).catch(()=>{});});
  async function uploadQueue(state){
    if(state.busy || !state.queue.length)return;
    if(!demoMode && !/^https:\/\/[-a-z0-9.]+$/i.test(apiBase)){
      setStatus(state,'이미지 서버 주소가 아직 설정되지 않았습니다.',true);
      return;
    }
    state.busy=true;state.pick.disabled=true;state.retry.hidden=true;
    let verify=null;
    try{
      setStatus(state,'이미지를 준비하고 있습니다…');
      const files=[];
      for(const f of state.queue) files.push(await normalizeImage(f.file));
      let images;
      if(demoMode){
        images=files.map(f=>{
          const b=new Uint8Array(16);crypto.getRandomValues(b);
          const id=Array.from(b,x=>x.toString(16).padStart(2,'0')).join('')+'.'+(f.type==='image/png'?'png':f.type==='image/jpeg'?'jpg':'webp');
          demoUrls.set(id,URL.createObjectURL(f));
          const b2=new Uint8Array(32);crypto.getRandomValues(b2);
          const token=[...b2].map(x=>x.toString(16).padStart(2,'0')).join('');
          return {id,token,bytes:f.size};
        });
      }else{
        setStatus(state,'이미지 업로드 보안 인증을 진행해 주세요.');
        verify=await getTurnstileToken(state);
        const data=new FormData();data.append('turnstileToken',verify.token);
        data.append('sourcePath',location.pathname.replace(/\/+$/,'')||'/');
        files.forEach(f=>data.append('files',f,f.name));
        setStatus(state,'이미지를 업로드하고 있습니다…');
        const resp=await fetch(apiBase+'/api/upload',{method:'POST',mode:'cors',credentials:'omit',body:data});
        const result=await resp.json().catch(()=>({}));
        if(!resp.ok||result.ok!==true||!Array.isArray(result.images))throw Error(result.error||'이미지 업로드에 실패했습니다.');
        images=result.images;
        if(images.length!==files.length)throw Error('서버에서 처리한 이미지 개수가 다릅니다.');
      }
      if(!images.every(validImage))throw Error('서버의 이미지 식별자/열람키가 잘못됐습니다.');
      const added=state.queue.slice();
      remember(images); // Stored under calfstation.tistory.com for the uploader's current browser.
      state.uploaded.push(...images);
      state.uploadedThumbs.push(...added.map((item,index)=>({id:images[index].id,token:images[index].token,preview:item.preview,file:item.file})));
      state.queue=[];
      renderQueue(state);
      // V3: uploaded image IDs remain in per-comment memory. The native editor
      // is not touched at upload time, so the visitor sees only their own prose.
      setStatus(state,'이미지 '+state.uploaded.length+'장 준비 완료 · 아래 [등록]을 누르면 함께 첨부됩니다.');
    }catch(e){
      state.retry.hidden=false;
      setStatus(state,String(e.message||e)+' · [재시도]로 다시 올릴 수 있습니다.',true);
    }finally{
      if(verify&&verify.cleanup)verify.cleanup();
      state.busy=false;
      renderQueue(state);
    }
  }
  function renderQueue(state){
    state.previews.replaceChildren();
    for(const item of state.uploadedThumbs){
      const node=document.createElement('div');node.className='calf-cphoto-thumb is-done';
      const img=document.createElement('img');img.src=item.preview;img.alt='업로드 완료한 이미지';
      const small=document.createElement('small');small.textContent='첨부 완료';
      const remove=document.createElement('button');remove.type='button';remove.textContent='×';remove.setAttribute('aria-label','이미지 첨부 취소');
      remove.disabled=state.sending||state.busy;
      remove.addEventListener('click',()=>{
        if(state.sending||state.busy)return;
        state.uploaded=state.uploaded.filter(image=>image.id!==item.id);
        state.uploadedThumbs=state.uploadedThumbs.filter(x=>x!==item);
        URL.revokeObjectURL(item.preview);
        renderQueue(state);
        setStatus(state,state.uploaded.length?'이미지 '+state.uploaded.length+'장 준비 완료 · [등록]을 누르세요.':'이미지 첨부를 취소했습니다.');
      });
      node.append(img,small,remove);
      // Owner/author can back up a read code for use on another device.
      const copy=document.createElement('button');copy.type='button';copy.className='calf-cphoto-copy-key';
      copy.textContent='열람 코드 복사';copy.title='다른 기기에서 비밀 이미지를 열람할 때 필요합니다.';
      copy.disabled=state.sending||state.busy;
      copy.addEventListener('click',async()=>{
        try{await navigator.clipboard.writeText(item.id+':'+item.token);setStatus(state,'비밀 이미지 열람 코드를 복사했습니다. 다른 사람에게 공유하지 마세요.');}
        catch(_){setStatus(state,'복사 기능이 제한된 환경입니다. 같은 브라우저에서는 자동 열람됩니다.',true);}
      });
      node.appendChild(copy);state.previews.appendChild(node);
    }
    state.queue.forEach((item,index)=>{
      const node=document.createElement('div');node.className='calf-cphoto-thumb';
      const img=document.createElement('img');img.src=item.preview;img.alt='업로드 예정 이미지 '+(index+1);
      const small=document.createElement('small');small.textContent=item.file.name;
      const remove=document.createElement('button');remove.type='button';remove.setAttribute('aria-label','이미지 '+(index+1)+' 제거');remove.textContent='×';
      remove.addEventListener('click',()=>{if(state.busy)return;URL.revokeObjectURL(item.preview);state.queue.splice(index,1);renderQueue(state);});
      node.append(img,small,remove);state.previews.appendChild(node);
    });
    state.pick.disabled=state.busy||(state.uploaded.length+state.queue.length>=MAX_FILES);
    if(state.details)state.details.hidden=!(state.busy||state.queue.length||state.uploaded.length||state.status.textContent);
  }
  function addSelected(state,files){
    if(state.busy){setStatus(state,'이미지 업로드가 끝난 뒤 다시 선택해 주세요.',true);return;}
    let added=0;
    for(const file of Array.from(files||[])){
      if(state.uploaded.length+state.queue.length>=MAX_FILES){setStatus(state,'댓글 하나에 최대 3장까지 첨부할 수 있습니다.',true);break;}
      if(!['image/png','image/jpeg','image/webp'].includes(file.type)||!file.size||file.size>MAX_FILE_BYTES){setStatus(state,'PNG·JPG·WebP, 한 장 5MB 이하 이미지만 첨부할 수 있습니다.',true);continue;}
      state.queue.push({file,preview:URL.createObjectURL(file)});added++;
    }
    renderQueue(state);
    if(added)void uploadQueue(state);  // One tap: choose -> upload -> native [등록].
  }
  function iconSvg(){return '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8" cy="9" r="2"/><path d="m4 17 5-5 4 4 3-3 4 4"/></svg>';}
  function insertPanel(area){
    const editor=area.querySelector('.tt-cmt[contenteditable="true"],textarea');
    if(!editor)return;
    const old=states.get(area);
    const form=area.closest('form')||area.querySelector('form')||area;
    const footer=area.querySelector('.tt-box-write,.tt-box-write-cmt,.tt-box-btn,.tt-btn-wrap');
    const inputWrap=area.querySelector('.tt-box-textarea')||area.querySelector('.tt-inner-g')||editor;
    if(old&&old.editor===editor){
      // React may rebuild its footer without changing the editor itself.
      // Reattach our original controls instead of creating duplicate handlers.
      if(!old.tools.isConnected||!old.details.isConnected){
        if(footer){footer.insertBefore(old.tools,footer.firstChild);footer.insertAdjacentElement('beforebegin',old.details);}
        else{inputWrap.insertAdjacentElement('afterend',old.tools);old.tools.insertAdjacentElement('afterend',old.details);}
      }
      return;
    }
    const tools=document.createElement('span');tools.className='calf-cphoto-tools';
    const pick=document.createElement('button');pick.type='button';pick.className='calf-cphoto-pick';
    pick.innerHTML=iconSvg()+'<span>이미지 첨부</span>';
    const input=document.createElement('input');input.type='file';input.hidden=true;input.accept='image/png,image/jpeg,image/webp';input.multiple=true;
    tools.append(pick,input);
    const details=document.createElement('div');details.className='calf-cphoto-details';details.hidden=true;
    const previews=document.createElement('div');previews.className='calf-cphoto-queue';
    const actions=document.createElement('div');actions.className='calf-cphoto-detail-actions';
    const retry=document.createElement('button');retry.type='button';retry.textContent='↻ 다시 올리기';retry.hidden=true;
    actions.append(retry);
    const status=document.createElement('div');status.className='calf-cphoto-status';status.setAttribute('role','status');status.setAttribute('aria-live','polite');
    const challenge=document.createElement('div');challenge.className='calf-cphoto-turnstile';
    const privacy=document.createElement('small');privacy.className='calf-cphoto-privacy';
    privacy.textContent='PNG·JPG·WebP · 1장 5MB 이하 · 최대 3장 · Ctrl+V 지원 · 비밀댓글도 가능';
    details.append(previews,actions,status,challenge,privacy);
    if(footer){
      footer.insertBefore(tools,footer.firstChild);
      footer.insertAdjacentElement('beforebegin',details);
    }else{
      inputWrap.insertAdjacentElement('afterend',tools);
      tools.insertAdjacentElement('afterend',details);
    }
    const state={area,editor,form,tools,pick,input,details,previews,status,challenge,retry,queue:[],uploaded:[],uploadedThumbs:[],busy:false,sending:false,allowNativeOnce:false,originalText:'',submitVeil:null,restoreTimer:null};
    states.set(area,state);
    pick.addEventListener('click',()=>input.click());
    input.addEventListener('change',()=>{addSelected(state,input.files);input.value='';});
    retry.addEventListener('click',()=>{retry.hidden=true;void uploadQueue(state);});
    editor.addEventListener('paste',event=>{
      const imgs=Array.from(event.clipboardData?.items||[]).filter(x=>x.kind==='file'&&x.type.startsWith('image/')).map(x=>x.getAsFile()).filter(Boolean);
      if(!imgs.length)return;
      event.preventDefault();addSelected(state,imgs);
    });
    // V4 · The image IDs and read keys are stored separately until native [등록] is pressed.
    // We briefly insert them so Tistory's original React handler sends them,
    // but the raw marker is never shown in the visitor's compose experience.
    function isNativeRegister(button){
      if(!button || button.closest('.calf-cphoto-tools,.calf-cphoto-details'))return false;
      const label=[button.textContent,button.getAttribute('aria-label'),button.getAttribute('title')].join(' ').trim();
      return button.matches('.tt-btn_register,.tt-btn-register')||/^(?:등록|댓글 등록|답글 등록|등록하기)(?:\s|$)/.test(label);
    }
    function nativeRegisterButton(){
      return [...area.querySelectorAll('button,input[type="submit"]')].find(isNativeRegister)||null;
    }
    function blockEvent(event){
      if(!event)return;
      event.preventDefault();event.stopImmediatePropagation();
    }
    function cleanSubmitVeil(){
      if(state.submitVeil){state.submitVeil.remove();state.submitVeil=null;}
      state.area.classList.remove('calf-cphoto-submitting');
    }
    function coverNativeEditor(){
      const editor=state.editor;
      if(!editor.isConnected)return;
      const container=editor.parentElement;
      if(!container)return;
      container.classList.add('calf-cphoto-commit-root');
      const preview=document.createElement('div');
      preview.className='calf-cphoto-submit-veil';
      const lines=document.createElement('span');lines.textContent=state.originalText;
      const sending=document.createElement('small');sending.className='calf-cphoto-sending-label';
      sending.textContent='🖼️ 이미지 '+state.uploaded.length+'장 함께 등록 중…';
      preview.append(lines,sending);
      // Position the transparent visual layer exactly over the actual editor.
      preview.style.left=editor.offsetLeft+'px';preview.style.top=editor.offsetTop+'px';
      preview.style.width=editor.offsetWidth+'px';preview.style.minHeight=Math.max(45,editor.offsetHeight)+'px';
      const computed=getComputedStyle(editor);
      preview.style.padding=computed.padding;
      preview.style.fontSize=computed.fontSize;
      preview.style.lineHeight=computed.lineHeight;
      container.append(preview);
      state.submitVeil=preview;
      state.area.classList.add('calf-cphoto-submitting');
    }
    function setNativeEditorText(value){
      const editor=state.editor;
      if(!editor.isConnected)return;
      if(editor.matches('textarea')){
        const setter=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;
        setter.call(editor,String(value));
        editor.dispatchEvent(new Event('input',{bubbles:true}));
      }else{
        // Preserve plain-text newlines; the editor remains the same React node.
        editor.focus({preventScroll:true});
        editor.textContent=String(value);
        editor.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertReplacementText',data:String(value)}));
      }
    }
    function resetAfterSuccess(){
      if(state.restoreTimer){clearTimeout(state.restoreTimer);state.restoreTimer=null;}
      cleanSubmitVeil();state.sending=false;state.allowNativeOnce=false;
      for(const item of state.uploadedThumbs)URL.revokeObjectURL(item.preview);
      for(const item of state.queue)URL.revokeObjectURL(item.preview);
      state.uploaded=[];state.uploadedThumbs=[];state.queue=[];state.originalText='';
      state.retry.hidden=true;state.status.textContent='';
      renderQueue(state);
    }
    function checkSubmissionFinished(){
      if(!state.sending)return;
      if(!state.editor.isConnected){resetAfterSuccess();return;}
      const current=readEditorText(state.editor);
      if(!current.trim())resetAfterSuccess();
    }
    editor.addEventListener('input',()=>{
      if(state.sending && !readEditorText(editor).trim())resetAfterSuccess();
    });
    function restoreAfterAttempt(){
      if(!state.sending)return;
      if(!state.editor.isConnected){resetAfterSuccess();return;}
      // No clearing detected. Tistory may have rejected registration.
      // Restore exactly what the visitor typed; never leave the marker visible.
      const current=readEditorText(state.editor);
      if(current.includes('[[CALF_IMG:v2:')||current.includes('[[CALF_PRIV_IMG:v1:'))setNativeEditorText(state.originalText);
      cleanSubmitVeil();state.sending=false;state.allowNativeOnce=false;
      renderQueue(state);
      setStatus(state,'등록 결과를 확인해 주세요. 등록되지 않았다면 [등록]을 다시 누르면 사진도 재시도됩니다.',false);
    }
    async function submitWithImages(button){
      if(state.sending)return;
      if(!state.uploaded.length)return;
      if(state.busy||state.queue.length)return;
      if(!button){setStatus(state,'기존 등록 버튼을 찾지 못해 전송을 중단했습니다. 댓글 내용은 그대로 유지됐습니다.',true);return;}
      state.sending=true;
      state.originalText=readEditorText(state.editor);
      coverNativeEditor();
      const items=state.uploaded.slice();
      const wasSecret=isSecret(area);
      if(!addToEditor(state.editor,items,wasSecret)){
        setNativeEditorText(state.originalText);
        cleanSubmitVeil();state.sending=false;
        setStatus(state,'댓글에 사진을 연결할 수 없어 등록을 중단했습니다. 작성 내용은 유지됩니다.',true);
        return;
      }
      // Allow Tistory's controlled React editor to process the input event
      // before invoking the same original submit button.
      await new Promise(resolve=>setTimeout(resolve,90));
      if(!state.editor.isConnected||!items.every(item=>readEditorText(state.editor).includes(marker(item,wasSecret)))||isSecret(area)!==wasSecret){
        if(state.editor.isConnected)setNativeEditorText(state.originalText);
        cleanSubmitVeil();state.sending=false;
        setStatus(state,'입력창이 갱신되어 자동 연결을 중단했습니다. 다시 [등록]을 누르세요.',true);
        return;
      }
      state.allowNativeOnce=true;
      button=(button.isConnected ? button : nativeRegisterButton());
      if(!button){restoreAfterAttempt();return;}
      button.click(); // unmodified native Tistory React registration handler
      window.setTimeout(()=>{state.allowNativeOnce=false;},0);
      [300,850,1750].forEach(ms=>window.setTimeout(checkSubmissionFinished,ms));
      state.restoreTimer=window.setTimeout(restoreAfterAttempt,3800);
    }
    function checkBlockReason(){
      if(state.busy)return '이미지 업로드가 끝난 후 등록해 주세요.';
      if(state.queue.length)return '이미지 업로드에 실패했습니다. [다시 올리기]를 이용해 주세요.';
      return '';
    }
    // Event interception is scoped to each original comment form only. It does
    // not replace or monkey-patch React's internal handler.
    area.addEventListener('click',event=>{
      const button=event.target.closest('button,input[type="submit"]');
      if(!isNativeRegister(button))return;
      if(state.allowNativeOnce){state.allowNativeOnce=false;return;}
      if(state.sending){blockEvent(event);return;}
      const reason=checkBlockReason();
      if(reason){blockEvent(event);setStatus(state,reason,true);return;}
      if(!state.uploaded.length)return;
      blockEvent(event);
      void submitWithImages(button);
    },true);
    if(form&&form.tagName==='FORM')form.addEventListener('submit',event=>{
      if(state.sending)return; // Only the original React submit runs on the second pass.
      const reason=checkBlockReason();
      if(reason){blockEvent(event);setStatus(state,reason,true);return;}
      if(!state.uploaded.length)return;
      blockEvent(event);
      void submitWithImages(nativeRegisterButton());
    },true);
    editor.addEventListener('keydown',event=>{
      if(state.sending){event.preventDefault();return;}
      if(state.uploaded.length && (event.ctrlKey||event.metaKey) && event.key==='Enter'){
        blockEvent(event);
        void submitWithImages(nativeRegisterButton());
      }
    },true);
    renderQueue(state);
  }
  function showLockedImage(grid,id){
    const lock=document.createElement('div');lock.className='calf-cphoto-private-locked';
    const label=document.createElement('span');label.textContent='🔒 비밀 첨부 이미지';
    const button=document.createElement('button');button.type='button';button.textContent='열람 코드 입력';
    button.addEventListener('click',async()=>{
      const given=prompt('작성자는 복사해 둔 이미지 열람 코드(id:키), 관리자는 전용 ADMIN_VIEW_TOKEN을 입력하세요.');
      if(!given)return;
      let key=String(given).trim();
      if(key.startsWith(id+':'))key=key.slice(id.length+1);
      if(!KEY_RE.test(key)){alert('열람 코드는 64자리 영숫자(16진수)입니다.');return;}
      try{
        const blob=await authorizedImageBlob(id,key);
        if(key !== adminToken()){
          // Admin master tokens are not stored persistently. Per-image tokens from
          // an author's backup can be entered as "id:key" and saved locally.
          if(String(given).trim().startsWith(id+':')){ownedImages[id]=key;saveOwned();}
          else saveAdminToken(key);
        }
        lock.replaceWith(makeImageLink(id,blob));
      }catch(e){alert(String(e.message||e));}
    });
    lock.append(label,button);grid.appendChild(lock);
  }
  function makeImageLink(id,blobUrl){
    const a=document.createElement('a');a.href='#';a.setAttribute('aria-label','첨부한 이미지 크게 보기');
    const img=document.createElement('img');img.src=blobUrl;img.alt='첨부한 게임 스크린샷';img.loading='lazy';img.decoding='async';
    a.appendChild(img);a.addEventListener('click',e=>{e.preventDefault();openLightbox(blobUrl);});return a;
  }
  function appendAuthorizedPhoto(grid,id,token,secret){
    if(!KEY_RE.test(token)){showLockedImage(grid,id);return;}
    const holder=document.createElement('span');holder.textContent='사진 불러오는 중…';holder.className='calf-cphoto-status';grid.appendChild(holder);
    authorizedImageBlob(id,token).then(blob=>{
      if(holder.isConnected)holder.replaceWith(makeImageLink(id,blob));
    }).catch(()=>{
      if(!holder.isConnected)return;holder.remove();
      if(secret)showLockedImage(grid,id);
      else{const err=document.createElement('span');err.textContent='첨부 이미지를 불러올 수 없습니다.';grid.appendChild(err);}
    });
  }
  function decorateComments(){
    document.querySelectorAll('[data-tistory-react-app="Comment"] .tt-wrap-desc .tt_desc').forEach(desc=>{
      if(desc.dataset.calfCphotoDone==='1')return;
      const raw=desc.textContent;
      if(!raw.includes('[[CALF_IMG:v2:')&&!raw.includes('[[CALF_PRIV_IMG:v1:'))return;
      const images=[];const textNodes=[];const walker=document.createTreeWalker(desc,NodeFilter.SHOW_TEXT);
      while(walker.nextNode())textNodes.push(walker.currentNode);
      for(const node of textNodes){
        if(!node.nodeValue.includes('[[CALF_'))continue;
        node.nodeValue=node.nodeValue.replace(PUB_RE,(_,id,token)=>{
          if(ID_RE.test(id)&&KEY_RE.test(token)&&images.length<MAX_FILES)images.push({id,token,secret:false});return '';
        }).replace(PRIV_RE,(_,id)=>{
          if(ID_RE.test(id)&&images.length<MAX_FILES)images.push({id,token:null,secret:true});return '';
        });
      }
      if(!images.length)return;
      const row=desc.closest('.tt-wrap-desc')||desc.parentElement;
      const grid=document.createElement('div');grid.className='calf-cphoto-rendered';
      const unique=new Set();
      for(const img of images){
        if(unique.has(img.id))continue;unique.add(img.id);
        const key=img.secret?(ownedImages[img.id]||adminToken()):img.token;
        appendAuthorizedPhoto(grid,img.id,key,img.secret);
      }
      row.appendChild(grid);desc.dataset.calfCphotoDone='1';
    });
  }
  let lightbox=null;
  function openLightbox(url){
    if(!lightbox){
      lightbox=document.createElement('div');lightbox.className='calf-cphoto-lightbox';lightbox.hidden=true;
      const img=document.createElement('img');img.alt='첨부한 이미지 확대';
      const close=document.createElement('button');close.type='button';close.textContent='✕ 닫기';
      close.addEventListener('click',()=>{lightbox.hidden=true;img.removeAttribute('src');});
      lightbox.addEventListener('click',e=>{if(e.target===lightbox)close.click();});
      lightbox.append(img,close);document.body.appendChild(lightbox);
      document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!lightbox.hidden)close.click();});
    }
    lightbox.querySelector('img').src=url;lightbox.hidden=false;
    lightbox.querySelector('button').focus();
  }
  function scan(){
    queuedScan=false;
    document.querySelectorAll('[data-tistory-react-app="Comment"] .tt-area-write').forEach(insertPanel);
    decorateComments();
  }
  function schedule(){if(queuedScan)return;queuedScan=true;setTimeout(scan,120);}
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',scan,{once:true});else scan();
  const obs=new MutationObserver(changes=>{
    if(changes.every(m=>m.target.nodeType===1 && (m.target.closest('.calf-cphoto-panel,.calf-cphoto-rendered,.calf-cphoto-lightbox'))))return;
    if(changes.some(m=>m.addedNodes.length || m.removedNodes.length))schedule();
  });
  obs.observe(document.body,{childList:true,subtree:true});
})();
