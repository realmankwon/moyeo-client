const {_electron:electron,expect}=require('@playwright/test');const fs=require('node:fs/promises'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');const {WebSocketServer}=require('ws');
const root=path.resolve(__dirname,'..'),me='a'.repeat(26),other='b'.repeat(26),room='c'.repeat(26),team='d'.repeat(26),postId='e'.repeat(26);const ids=Array.from({length:213},(_,i)=>String(300+i).padStart(26,'0'));
const olderPostId=i=>String(1000+i).padStart(26,'0'),tocRoot='9'.repeat(26),missingRoot='8'.repeat(26);
(async()=>{let app,websocket,denied=true,slowOpened=0;const bytes=new Map(),meta=new Map(),requests=[],now=Date.now();
 const original={id:tocRoot,channel_id:room,user_id:other,message:'TOC Asia 2026',create_at:now-320000};
 const posts=[...Array.from({length:207},(_,i)=>({id:olderPostId(i),channel_id:room,user_id:other,message:'이전 사진 '+i,create_at:now-300000+i*1000,file_ids:[ids[i+6]],root_id:({1:tocRoot,2:tocRoot,4:olderPostId(3),5:missingRoot})[i]||''})),{id:'f'.repeat(26),channel_id:room,user_id:other,message:'큰 파일',create_at:now-20000,file_ids:[ids[5]]},{id:postId,channel_id:room,user_id:other,message:'한번에 보낸 파일',create_at:now-1000,file_ids:[ids[1],ids[2],ids[0],ids[3],ids[4]]}];
 const server=http.createServer(async(req,res)=>{const chunks=[];for await(const chunk of req)chunks.push(chunk);const body=chunks.length?JSON.parse(Buffer.concat(chunks).toString()):{},url=new URL(req.url,'http://fixture'),route=url.pathname;requests.push({route,method:req.method});res.setHeader('Content-Type','application/json');let value={};
  if(route==='/api/v4/users/login'){res.setHeader('Token','fixture');value={id:me};}else if(route==='/api/v4/users/me')value={id:me,username:'tester',roles:'system_user'};else if(route==='/api/v4/users/me/channels')value=[{id:room,type:'O',name:'files',display_name:'파일 검증',team_id:team,last_post_at:now}];else if(route==='/api/v4/users/me/teams')value=[{id:team,display_name:'검증'}];else if(route==='/api/v4/users/me/preferences'||route==='/api/v4/emoji')value=[];else if(route==='/api/v4/users/ids')value=body.map(id=>({id,username:id===me?'tester':'friend'}));
  else if(route==='/api/v4/channels/'+room+'/posts'){let end=posts.length;if(url.searchParams.has('before'))end=posts.findIndex(post=>post.id===url.searchParams.get('before'));const page=posts.slice(0,Math.max(0,end)).slice(-60);value={order:page.map(post=>post.id),posts:Object.fromEntries(page.map(post=>[post.id,post]))};}
  else if(route==='/api/v4/posts/'+tocRoot)value=original;
  else if(route==='/api/v4/posts/'+missingRoot){res.statusCode=404;return res.end('{"message":"missing post"}');}
  else if(route.includes('/files/')){const id=route.split('/')[4];if(route.endsWith('/info'))value=meta.get(id);else{if(id===ids[4]&&denied){res.statusCode=403;return res.end('{"message":"forbidden"}');}res.setHeader('Content-Type',meta.get(id)?.mime_type||'application/octet-stream');if(id===ids[5]){slowOpened++;const timer=setInterval(()=>res.write(Buffer.alloc(4096,65)),10);res.on('close',()=>clearInterval(timer));return;}return res.end(bytes.get(id));}}
  else if(route.endsWith('/reactions'))value=[];res.end(JSON.stringify(value));
 });websocket=new WebSocketServer({server});websocket.on('connection',socket=>{socket.on('message',raw=>{const value=JSON.parse(raw);if(value.action==='authentication_challenge')socket.send(JSON.stringify({event:'hello',data:{},seq:0}));else if(value.action==='ping')socket.send(JSON.stringify({seq_reply:value.seq,status:'OK'}));});});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{const profile=await fs.mkdtemp(path.join(root,'test-results/media-batch-profile-')),folder=await fs.mkdtemp(path.join(root,'test-results/media-batch-files-')),env={...process.env};delete env.ELECTRON_RUN_AS_NODE;app=await electron.launch({args:[root,'--user-data-dir='+profile],env});const page=await app.firstWindow();page.setDefaultTimeout(15000);const errors=[];page.on('pageerror',error=>{errors.push(error.message);console.error('PAGE ERROR',error.message);});page.on('console',message=>{if(message.type()==='error')console.error('CONSOLE ERROR',message.text());});
  await app.evaluate(({safeStorage,Tray,dialog,shell},folder)=>{safeStorage.isAsyncEncryptionAvailable=async()=>true;safeStorage.encryptStringAsync=async value=>Buffer.from('fixture:'+value);safeStorage.decryptStringAsync=async value=>({result:value.toString().slice(8),shouldReEncrypt:false});Tray.prototype.displayBalloon=function(){};globalThis.__folderCalls=0;globalThis.__cancelFolder=false;globalThis.__openedFolders=[];dialog.showOpenDialog=async()=>{globalThis.__folderCalls++;return {canceled:globalThis.__cancelFolder,filePaths:globalThis.__cancelFolder?[]:[folder]};};shell.openPath=async target=>{globalThis.__openedFolders.push(target);return '';};},folder);
  const encoded=await page.evaluate(()=>[[1200,800],[300,2000]].map(([width,height])=>{const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;const context=canvas.getContext('2d');context.fillStyle='#6d8bd1';context.fillRect(0,0,width,height);context.fillStyle='white';context.fillRect(10,10,width-20,height-20);return canvas.toDataURL('image/png').split(',')[1];}));
  for(let i=0;i<ids.length;i++){const data=i===2||i===3||i===4?Buffer.from('original-'+i):Buffer.from(encoded[i===1?1:0],'base64');bytes.set(ids[i],data);meta.set(ids[i],{id:ids[i],name:i<2?'same.png':i<4?'note.txt':i===4?'blocked.txt':i===5?'slow.bin':'photo-'+i+'.png',size:i===5?10485760:data.length,mime_type:i===5?'application/octet-stream':i>=2&&i<=4?'text/plain':'image/png',create_at:now-i});}
  await fs.writeFile(path.join(folder,'same.png'),'keep-existing');await page.locator('[name=server]').fill('127.0.0.1:'+server.address().port);await page.locator('[name=login]').fill('tester');await page.locator('[name=password]').fill('fixture');await page.getByRole('button',{name:'연결하기',exact:true}).click();await expect(page.locator('[data-message-id="'+postId+'"] [data-download-files]')).toBeVisible().catch(async error=>{console.error('REQUESTS',JSON.stringify(requests));console.error('BODY',await page.locator('body').innerText());throw error;});
  const viewer=page.locator('#viewer-dialog'),strip=viewer.locator('[data-strip]');
  await page.locator(`[data-message-id="${postId}"] [data-open-file="${ids[0]}"]`).click();
  await expect(viewer.locator('.viewer-count')).toHaveText('이 메시지의 사진 · 2 / 2 · ← → 이동');
  assert.deepEqual(await strip.evaluateAll(items=>items.map(item=>item.dataset.strip)),[ids[1],ids[0]]);
  await expect(viewer.locator('#viewer-next')).toBeDisabled();
  await page.keyboard.press('ArrowRight');
  await expect(viewer.locator('.strip-item.active')).toHaveAttribute('data-strip',ids[0]);
  await page.keyboard.press('ArrowLeft');
  await expect(viewer.locator('.strip-item.active')).toHaveAttribute('data-strip',ids[1]);
  await expect(viewer.locator('#viewer-prev')).toBeDisabled();
  await strip.last().click();
  await expect(viewer.locator('.strip-item.active')).toHaveAttribute('data-strip',ids[0]);
  await page.keyboard.press('ArrowLeft');
  await expect(viewer.locator('.strip-item.active')).toHaveAttribute('data-strip',ids[1]);
  await viewer.locator('#viewer-close').click();
  await page.locator(`[data-open-file="${ids[212]}"]`).click();
  await expect(viewer.locator('.viewer-count')).toHaveText('이 메시지의 사진 · 1 / 1');
  await expect(viewer.locator('#viewer-prev')).toBeDisabled();
  await expect(viewer.locator('#viewer-next')).toBeDisabled();
  await viewer.locator('#viewer-close').click();
  await page.locator('[data-message-id="'+postId+'"] [data-download-files]').click();await expect(page.locator('#batch-retry-failed')).toBeVisible().catch(async error=>{console.error('BATCH BODY',await page.locator('body').innerText());throw error;});assert.equal(await app.evaluate(()=>globalThis.__folderCalls),1);assert.equal(await fs.readFile(path.join(folder,'same.png'),'utf8'),'keep-existing');const firstFiles=await fs.readdir(folder);assert.equal(firstFiles.length,5);assert.ok(firstFiles.includes('same (2).png')&&firstFiles.includes('same (3).png')&&firstFiles.includes('note.txt')&&firstFiles.includes('note (2).txt'));await page.locator('[data-saved-folder]').click();assert.deepEqual(await app.evaluate(()=>globalThis.__openedFolders),[folder]);
  denied=false;await page.locator('#batch-retry-failed').click();await expect(page.locator('#saved-file-notice')).toContainText('1개 파일 저장 완료');await expect.poll(()=>app.evaluate(()=>globalThis.__folderCalls)).toBe(2);assert.deepEqual(await fs.readFile(path.join(folder,'blocked.txt')),bytes.get(ids[4]));
  await page.locator('[data-message-id="'+postId+'"] [data-select-files]').click();await expect(page.locator('#library-content .library-card')).toHaveCount(5);await expect(page.locator('#library-selection-count')).toHaveText('0개 선택');await page.locator('[data-select-file="'+ids[0]+'"]').check();await page.locator('[data-select-file="'+ids[2]+'"]').check();await expect(page.locator('#library-selection-count')).toHaveText('2개 선택');await page.locator('#file-search').fill('note');await expect(page.locator('#library-content .library-card')).toHaveCount(2);await expect(page.locator('#library-selection-count')).toHaveText('2개 선택');await page.locator('#file-search').fill('');
  await app.evaluate(()=>{globalThis.__cancelFolder=true;});await page.locator('#library-save-selected').click();await expect(page.locator('#library-batch-status')).toContainText('취소됨');await expect(page.locator('#library-selection-count')).toHaveText('2개 선택');await app.evaluate(()=>{globalThis.__cancelFolder=false;});await page.locator('#library-save-selected').click();await expect(page.locator('#library-batch-status')).toContainText('2개 저장');await expect(page.locator('#library-selection-count')).toHaveText('0개 선택');assert.equal(await app.evaluate(()=>globalThis.__folderCalls),4);
  // Measure the rendered geometry over animation frames, including fractional viewport sizes and both scrollbars.
  for(const id of ids.slice(0,2)){
   await page.locator('[data-library-preview="'+id+'"]').click();await expect.poll(()=>page.locator('.viewer-image').evaluate(image=>image.naturalWidth)).toBeGreaterThan(0);
   await expect(strip).toHaveCount(2);
   for(const [width,height]of [[1180,800],[1051,721],[901,651]]){await app.evaluate(({BrowserWindow},size)=>BrowserWindow.getAllWindows()[0].setSize(...size),[width,height]);
    for(const mode of ['fit','actual-size']){await page.locator('#viewer-'+mode).click();await page.waitForTimeout(80);const spread=await page.locator('#viewer-stage').evaluate(async stage=>{await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));const samples=[];for(let i=0;i<40;i++){await new Promise(requestAnimationFrame);const rect=stage.querySelector('img').getBoundingClientRect();samples.push([rect.x,rect.y,rect.width,rect.height,stage.scrollLeft,stage.scrollTop]);}return samples[0].map((_,i)=>Math.max(...samples.map(row=>row[i]))-Math.min(...samples.map(row=>row[i])));});assert.ok(spread.every(value=>value<.25),'Viewer geometry must stay still: '+JSON.stringify({id,width,height,mode,spread}));}
   }
   await page.locator('#viewer-actual-size').click();await page.locator('#viewer-zoom-in').click();await page.locator('#viewer-stage').evaluate(stage=>{stage.scrollLeft=100;stage.scrollTop=120;});const pan=await page.locator('#viewer-stage').evaluate(stage=>[stage.scrollLeft,stage.scrollTop]);await page.waitForTimeout(150);assert.deepEqual(await page.locator('#viewer-stage').evaluate(stage=>[stage.scrollLeft,stage.scrollTop]),pan);
   const stage = page.locator('#viewer-stage');
   const scroll = () => stage.evaluate(area => [area.scrollLeft, area.scrollTop]);
   const start = await stage.evaluate(area => {
    area.scrollTo(0, 0);
    const bounds = area.getBoundingClientRect();
    return { x: bounds.left + area.clientWidth / 2, y: bounds.top + area.clientHeight / 2,
      horizontal: area.scrollWidth > area.clientWidth };
   });
   await page.mouse.move(start.x, start.y);
   await page.mouse.down();
   await page.mouse.move(start.x - 70, start.y - 80, { steps: 4 });
   await page.mouse.up();
   assert.deepEqual(await scroll(), [start.horizontal ? 70 : 0, 80], 'Dragging the image pans each overflowing axis.');
   await page.mouse.move(start.x, start.y);
   assert.deepEqual(await scroll(), [start.horizontal ? 70 : 0, 80], 'Releasing the mouse stops panning.');
   await page.mouse.wheel(0, 100);
   await expect.poll(async () => (await scroll())[1]).toBeGreaterThan(80);
   await page.locator('#viewer-fit').click();
   assert.deepEqual(await scroll(), [0, 0]);
   await page.locator('#viewer-dialog').press('Escape');await expect(page.locator('#library-dialog')).toBeVisible();
  }
  await page.locator('#library-close').click();await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1180,800));await page.locator('#open-library').click();await expect(page.locator('#library-status')).toContainText('전체 대화 확인 완료',{timeout:20000});
  await page.locator(`[data-library-file="${ids[0]}"]`).click();
  await expect(viewer.locator(`[data-strip="${ids[6]}"]`)).toBeAttached();
  await viewer.locator('#viewer-close').click();
  const libraryView=page.getByLabel('보기 방식'),groups=page.locator('.library-message-group');
  await expect(libraryView).toHaveValue('files');
  await expect(groups).toHaveCount(0);
  await libraryView.selectOption('messages');
  await expect(groups).toHaveCount(206);
  await expect(page.locator('.library-message-group[open]')).toHaveCount(0);
  const tocGroup=page.locator(`[data-library-post="${tocRoot}"]`);
  const tocSummary=tocGroup.locator('summary');
  const tocPhoto=tocGroup.locator(`[data-library-file="${ids[8]}"]`);
  await expect(tocGroup.locator('.library-message-text')).toHaveText('TOC Asia 2026');
  await expect(groups.last()).toHaveAttribute('data-library-post',tocRoot);
  assert.equal(requests.filter(req=>req.route==='/api/v4/posts/'+tocRoot).length,1);
  await expect(tocPhoto).toBeHidden();
  await tocSummary.press('Enter');
  await expect(tocPhoto).toBeVisible();
  await tocSummary.press('Space');
  await expect(tocPhoto).toBeHidden();
  await tocSummary.click();
  assert.deepEqual(await tocGroup.locator('[data-library-file]').evaluateAll(items=>items.map(item=>item.dataset.libraryFile)),[ids[7],ids[8]]);
  await tocPhoto.click();
  await expect(viewer.locator('.viewer-count')).toHaveText('이 스레드의 사진 · 2 / 2 · ← → 이동');
  await page.keyboard.press('ArrowLeft');
  await expect(viewer.locator('.strip-item.active')).toHaveAttribute('data-strip',ids[7]);
  await viewer.locator('#viewer-close').click();
  const scannedGroup=page.locator(`[data-library-post="${olderPostId(3)}"]`);
  await expect(scannedGroup.locator('.library-message-text')).toHaveText('이전 사진 3');
  assert.deepEqual(await scannedGroup.locator('[data-library-file]').evaluateAll(items=>items.map(item=>item.dataset.libraryFile)),[ids[9],ids[10]]);
  await expect(page.locator(`[data-library-post="${missingRoot}"] .library-message-text`)).toHaveText('원문을 확인할 수 없습니다.');
  const messageGroup=page.locator(`[data-library-post="${postId}"]`);
  await expect(groups.first()).toHaveAttribute('data-library-post',postId);
  await expect(messageGroup.locator('.library-message-text')).toHaveText('한번에 보낸 파일');
  assert.deepEqual(await messageGroup.locator('[data-library-file]').evaluateAll(items=>items.map(item=>item.dataset.libraryFile)),[ids[1],ids[0]]);
  await messageGroup.locator('summary').click();
  await messageGroup.locator(`[data-library-file="${ids[0]}"]`).click();
  await expect(viewer.locator('.viewer-count')).toHaveText('이 메시지의 사진 · 2 / 2 · ← → 이동');
  await expect(strip).toHaveCount(2);
  await viewer.locator('#viewer-close').click();
  await page.locator('#file-sort').selectOption('oldest');
  await expect(groups.first()).toHaveAttribute('data-library-post',tocRoot);
  await expect(groups.last()).toHaveAttribute('data-library-post',postId);
  await expect(tocPhoto).toBeVisible();
  await page.locator('#file-sort').selectOption('newest');
  await page.locator('[data-file-filter=all]').click();
  await expect(messageGroup.locator('.library-card')).toHaveCount(5);
  await page.locator('#file-search').fill('note');
  await expect(groups).toHaveCount(1);
  await expect(messageGroup.locator('.library-card')).toHaveCount(2);
  await page.locator('#library-select-mode').click();
  await expect(messageGroup.locator(`[data-select-file="${ids[2]}"]`)).toBeVisible();
  await page.locator(`[data-select-file="${ids[2]}"]`).check();
  await libraryView.selectOption('files');
  await expect(groups).toHaveCount(0);
  await expect(page.locator(`[data-select-file="${ids[2]}"]`)).toBeChecked();
  await page.locator('#library-clear-selection').click();
  await page.locator('#library-select-mode').click();
  await page.locator('#file-search').fill('');
  await libraryView.selectOption('messages');
  await expect(tocPhoto).toBeVisible();
  await page.locator('#library-close').click();
  await page.locator('#open-library').click();
  await expect(libraryView).toHaveValue('messages');
  await expect(groups).toHaveCount(206);
  await expect(page.locator('.library-message-group[open]')).toHaveCount(0);
  await expect(page.locator('#library-selection-tools')).toBeHidden();
  await libraryView.selectOption('files');
  await page.locator('[data-file-filter=all]').click();
  await page.locator('#library-select-mode').click();
  await expect(page.locator('#library-content .library-card')).toHaveCount(213);
  const geometry=await page.locator('#library-content').evaluate(content=>({
    height:content.clientHeight,
    gap:parseFloat(getComputedStyle(content).rowGap),
    heights:[...content.querySelectorAll('.library-card')].map(card=>card.getBoundingClientRect().height),
  }));
  assert.ok(geometry.height>=geometry.heights[0]*3+geometry.gap*2,'The compact library should fit three full thumbnail rows');
  assert.ok(geometry.heights.every(height=>Math.abs(height-150)<1));
  await page.locator('#library-select-all').click();await expect(page.locator('#library-selection-count')).toHaveText('213개 선택');await page.locator('#library-clear-selection').click();
  await page.screenshot({path:path.join(root,'test-results/batch-selection-grid.png')});await page.locator('[data-select-file="'+ids[5]+'"]').check();await page.locator('#library-save-selected').click();await expect.poll(()=>slowOpened).toBeGreaterThan(0);await page.locator('#library-cancel-save').click();await expect(page.locator('#library-batch-status')).toContainText('취소됨');assert.ok(!(await fs.readdir(folder)).some(name=>name.endsWith('.part')));
  // Closing the file dialog does not stop a job, but logging out invalidates its session and cleans partial files.
  await page.locator('#library-save-selected').click();await expect.poll(()=>slowOpened).toBeGreaterThan(1);await page.locator('#library-close').click();await page.locator('#logout').click();await expect(page.locator('#remember-login')).toBeVisible();await expect.poll(async()=>!(await fs.readdir(folder)).some(name=>name.endsWith('.part'))).toBe(true);assert.ok(!errors.some(error=>/ResizeObserver loop|TypeError|ReferenceError/.test(error)),errors.join('\n'));
  console.log('PASS: collapsed thread groups, toggle and reopen behavior, compact library layout, file selection and thread-scoped viewer navigation');
 }finally{if(app)await app.close();for(const socket of websocket.clients)socket.terminate();websocket.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});
