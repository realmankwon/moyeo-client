const {_electron:electron,expect}=require('@playwright/test');const fs=require('node:fs/promises'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');const {WebSocketServer}=require('ws');
const root=path.resolve(__dirname,'..'),me='a'.repeat(26),other='b'.repeat(26),room='c'.repeat(26),team='d'.repeat(26),emojiId='e'.repeat(26);
(async()=>{
 const apps=[],pages=[],requests=[],uploads=[];let image,defaultImage,blocked=false,version=100;
 const issuedId='w'.repeat(26), otherTokenId='t'.repeat(26), secret='new-test-token-value';
 const accountTokens=new Map([[otherTokenId,{id:otherTokenId,user_id:other,description:'다른 계정 토큰',is_active:true,token:'other-test-secret'}]]);
 let tokensEnabled=true, tokenPermission=true, tokenMaxDays='14';
 const users=new Map([[me,{id:me,username:'alice',nickname:'앨리스',email:'alice@example.com',roles:'system_user',last_picture_update:0,props:{},mfa_secret:'never-return-this'}],[other,{id:other,username:'bob',nickname:'밥',email:'bob@example.com',roles:'system_user',last_picture_update:0,props:{}}]]);
 const preferences=new Map();
 let mailAvailable=true,pushAvailable=true,testAvailable=true;
 users.get(me).notify_props={desktop:'all',email:'false',mention_keys:'alice',auto_responder_message:'Preserve this setting'};
 const channel={id:room,type:'D',name:me+'__'+other,last_post_at:Date.now()-1000},posts=Array.from({length:30},(_,i)=>({id:String(1000+i).padStart(26,'0'),channel_id:room,user_id:i%2?other:me,message:'검증 메시지 '+i,create_at:Date.now()-60000+i*1000}));let websocket;
 const broadcast=user=>{for(const socket of websocket.clients)if(socket.readyState===1&&socket.authenticated)socket.send(JSON.stringify({event:'user_updated',data:{user:JSON.stringify(user)},seq:socket.sequence++}));};
 const server=http.createServer(async(req,res)=>{
  const chunks=[];for await(const chunk of req)chunks.push(chunk);const raw=Buffer.concat(chunks),url=new URL(req.url,'http://fixture'),route=url.pathname,token=req.headers.authorization?.slice(7),id=token==='alice'?me:other;let body={};if(raw.length&&!(req.headers['content-type']||'').includes('multipart'))body=JSON.parse(raw.toString());requests.push({route,method:req.method,id,body});res.setHeader('Content-Type','application/json');let data={};
  if(route==='/api/v4/users/login'){res.setHeader('Token',body.login_id);data=users.get(body.login_id==='alice'?me:other);}
  else if(route==='/api/v4/users/me')data=users.get(id);
  else if(route==='/api/v4/users/me/channels')data=[channel];
  else if(route==='/api/v4/users/me/teams')data=[];
  else if(route==='/api/v4/users/me/preferences'){
   if(req.method==='PUT'){
    assert.equal(body[0].user_id,id);
    preferences.set(id,body);
    data={status:'OK'};
   }else data=preferences.get(id)||[];
  }
  else if(route==='/api/v4/emoji')data=[];
  else if(route==='/api/v4/config/client')data={EnableUserAccessTokens:String(tokensEnabled),SendEmailNotifications:String(mailAvailable),SendPushNotifications:String(pushAvailable),EnableEmailBatching:'true',...(tokenMaxDays===null?{}:{MaximumPersonalAccessTokenLifetimeDays:tokenMaxDays})};
  else if(route==='/api/v4/notifications/test'&&req.method==='POST'){
   if(!testAvailable){res.statusCode=404;return res.end('{}');}
   data={status:'OK'};
  }
  else if(route===`/api/v4/users/${id}/patch`&&req.method==='PUT'){
   assert.deepEqual(Object.keys(body),['notify_props']);
   const user=users.get(id);
   user.notify_props=body.notify_props;
   broadcast(user);
   data=user;
  }
  else if(route===`/api/v4/users/${id}/tokens`){
   if(!tokenPermission){res.statusCode=403;return res.end('{}');}
   if(req.method==='POST'){
    assert.equal(tokensEnabled,true);
    assert.deepEqual(Object.keys(body).sort(),tokenMaxDays===null?['description']:['description','expires_at']);
    if(tokenMaxDays!==null){
     const expected=Date.now()+7*86400000;
     // Electron and the fixture can observe small clock corrections at different times.
     assert.ok(Math.abs(body.expires_at-expected)<=2000, `Expected 7-day expiry, received offset of ${body.expires_at-expected}ms`);
    }
    data={id:issuedId,user_id:id,description:body.description,is_active:true,expires_at:body.expires_at,token:secret};
    accountTokens.set(issuedId,data);res.statusCode=201;
   }else{assert.equal(url.searchParams.get('per_page'),'50');data=[...accountTokens.values()].filter(item=>item.user_id===id);}
  }else if(route.startsWith('/api/v4/users/tokens/')){
   const action=route.split('/').at(-1);
   if(req.method==='GET')data=accountTokens.get(action)??{};
   else{const token=accountTokens.get(body.token_id);assert.equal(token.user_id,id);if(action==='revoke')accountTokens.delete(token.id);else token.is_active=action==='enable';data={status:'OK'};}
  }
  else if(route==='/api/v4/users/ids')data=body.map(user=>users.get(user));
  else if(route==='/api/v4/channels/'+room+'/posts')data={order:posts.map(post=>post.id),posts:Object.fromEntries(posts.map(post=>[post.id,post]))};
  else if(route==='/api/v4/channels/'+room)data=channel;
  else if(route.endsWith('/reactions'))data=[];
  else if(route==='/api/v4/emoji/name/team_status')data={id:emojiId,name:'team_status'};
  else if(route==='/api/v4/emoji/'+emojiId+'/image'){res.setHeader('Content-Type','image/png');return res.end(defaultImage);}
  else if(/^\/api\/v4\/users\/[a-z0-9]{26}\/status\/custom$/.test(route)){
   const user=users.get(route.split('/')[4]);if(user.id!==id){res.statusCode=403;return res.end('{"message":"not your account"}');}if(blocked){res.statusCode=501;return res.end('{"message":"맞춤 상태가 비활성화되어 있습니다"}');}user.props.customStatus=req.method==='DELETE'?'':JSON.stringify(body);broadcast(user);data={status:'OK'};
  }else if(/^\/api\/v4\/users\/[a-z0-9]{26}\/image$/.test(route)){
   const user=users.get(route.split('/')[4]);if(req.method==='GET'){res.setHeader('Content-Type','image/png');return res.end(user.id===me?image:defaultImage);}if(user.id!==id){res.statusCode=403;return res.end('{"message":"not your account"}');}
   if(req.method==='POST'){const boundary=(req.headers['content-type']||'').match(/boundary=(.+)$/)[1],separator=Buffer.from('\r\n\r\n'),start=raw.indexOf(separator)+separator.length,end=raw.indexOf(Buffer.from('\r\n--'+boundary),start);assert.ok(raw.subarray(0,start).toString().includes('name="image"'));image=Buffer.from(raw.subarray(start,end));uploads.push(image);}else image=defaultImage;user.last_picture_update=++version;broadcast(user);data={status:'OK'};
  }else if(/^\/api\/v4\/users\/[a-z0-9]{26}\/status$/.test(route))data={status:'online'};
  else if(/^\/api\/v4\/users\/[a-z0-9]{26}$/.test(route))data=users.get(route.split('/')[4]);
  res.end(JSON.stringify(data));
 });websocket=new WebSocketServer({server});websocket.on('connection',socket=>{socket.sequence=0;socket.on('message',bytes=>{const value=JSON.parse(bytes);if(value.action==='authentication_challenge'){socket.token=value.data.token;socket.authenticated=true;socket.send(JSON.stringify({event:'hello',data:{},seq:socket.sequence++}));}else if(value.action==='ping')socket.send(JSON.stringify({seq_reply:value.seq,status:'OK'}));});});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const login=async(page,name)=>{await page.locator('[name=server]').fill('127.0.0.1:'+server.address().port);await page.locator('[name=login]').fill(name);await page.locator('[name=password]').fill('fixture');await page.getByRole('button',{name:'연결하기',exact:true}).click();await expect(page.locator('#message-input')).toBeVisible();};
 try{
  for(const name of ['alice','bob']){
   const profile=await fs.mkdtemp(path.join(root,'test-results/profile-')),env={...process.env};delete env.ELECTRON_RUN_AS_NODE;const app=await electron.launch({args:[root,'--user-data-dir='+profile],env});apps.push(app);const page=await app.firstWindow();pages.push(page);page.setDefaultTimeout(15000);
   await app.evaluate(({safeStorage,Tray})=>{safeStorage.isAsyncEncryptionAvailable=async()=>true;safeStorage.encryptStringAsync=async value=>Buffer.from('fixture:'+value);safeStorage.decryptStringAsync=async value=>({result:value.toString().slice(8),shouldReEncrypt:false});Tray.prototype.displayBalloon=function(){};});
   if(!image){const encoded=await page.evaluate(()=>{const canvas=document.createElement('canvas');canvas.width=120;canvas.height=60;const context=canvas.getContext('2d');context.fillStyle='#216c42';context.fillRect(0,0,120,60);return canvas.toDataURL('image/png').split(',')[1];});image=defaultImage=Buffer.from(encoded,'base64');}
   await login(page,name);await expect.poll(()=>page.evaluate(()=>realtime.isConnected())).toBe(true);
  }
  const [a,b]=pages;await b.locator('#message-input').fill('프로필 변경 중 유지할 초안');
  const messages=b.locator('#messages');
  await messages.hover();
  await b.mouse.wheel(0, 200 - Math.round(await messages.evaluate(area=>area.scrollTop)));
  await expect.poll(()=>messages.evaluate(area=>area.scrollTop)).toBeCloseTo(200,0);
  const scroll=await messages.evaluate(area=>area.scrollTop);
  await a.locator('.rail-bottom [data-profile="'+me+'"]').click();await a.locator('#profile-edit').click();await expect(a.locator('#account-photo-choose')).toBeVisible();assert.ok(!(await a.locator('#account-settings-content').innerText()).includes('never-return'));
  const photoFile=path.join(root,'test-results/profile-selected.png');await fs.writeFile(photoFile,defaultImage);await apps[0].evaluate(({dialog})=>{dialog.showOpenDialog=async()=>({canceled:true,filePaths:[]});});await a.locator('#account-photo-choose').click();await expect(a.locator('#account-photo-save')).toBeDisabled();
  await apps[0].evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},photoFile);await a.locator('#account-photo-choose').click();await expect(a.locator('#account-photo-save')).toBeEnabled();await expect.poll(()=>a.locator('#account-photo-preview').evaluate(img=>img.naturalWidth)).toBe(512);assert.equal(uploads.length,0,'Selection previews before uploading');
  await assert.rejects(a.evaluate(()=>window.messenger.saveProfileImage('forged')),/다시 선택/);assert.equal(uploads.length,0);await a.locator('#account-photo-save').click();await expect(a.locator('#account-photo-status')).toContainText('서버에 저장');assert.equal(uploads.length,1);assert.deepEqual(await apps[0].evaluate(({nativeImage},bytes)=>nativeImage.createFromBuffer(Buffer.from(bytes,'base64')).getSize(),uploads[0].toString('base64')),{width:512,height:512});await expect(b.locator('img[data-avatar="'+me+'"]').first()).toHaveAttribute('src',/\/101$/);
  await a.locator('#status-emoji-choose').click();await a.locator('#status-emoji-search').fill('coffee');await a.locator('[data-status-pick=coffee]').click();await a.locator('#account-custom-status-form [name=text]').fill('회의 중');await a.locator('[name=duration]').selectOption('one_hour');await a.locator('#account-custom-status-form [type=submit]').click();await expect(a.locator('#account-custom-status-result')).toContainText('서버에 저장');const saved=JSON.parse(users.get(me).props.customStatus);assert.equal(saved.emoji,'coffee');assert.ok(Date.parse(saved.expires_at)>Date.now());
  await expect(b.locator('.row-title [data-status-user="'+me+'"]').first()).toHaveAttribute('title','회의 중');await expect(b.locator('.chat-header [data-status-user="'+me+'"]')).toHaveAttribute('title','회의 중');await expect(b.locator('.sender [data-status-user="'+me+'"]').first()).toHaveAttribute('title','회의 중');await expect(a.locator('.rail-bottom [data-status-user="'+me+'"]')).toHaveAttribute('title','회의 중');await expect(b.locator('#message-input')).toHaveValue('프로필 변경 중 유지할 초안');assert.equal(await b.locator('#messages').evaluate(area=>area.scrollTop),scroll);
  const offlineSocket=[...websocket.clients].find(socket=>socket.token==='bob');offlineSocket.close();await expect(b.locator('#connection-label')).toContainText('재연결');users.get(me).props.customStatus=JSON.stringify({emoji:'coffee',text:'연결이 끊긴 동안 변경',duration:''});broadcast(users.get(me));await expect.poll(()=>b.evaluate(()=>realtime.isConnected()),{timeout:12000}).toBe(true);await expect(b.locator('.chat-header [data-status-user="'+me+'"]')).toHaveAttribute('title','연결이 끊긴 동안 변경');await expect(b.locator('#message-input')).toHaveValue('프로필 변경 중 유지할 초안');assert.equal(await b.locator('#messages').evaluate(area=>area.scrollTop),scroll);
  await a.locator('#status-emoji-choose').click();await a.locator('#status-emoji-search').fill('team_status');await a.locator('[data-status-pick=team_status]').click();await a.locator('#account-custom-status-form [name=text]').fill('서버 이모지 상태');await a.locator('[name=duration]').selectOption('');await a.locator('#account-custom-status-form [type=submit]').click();await expect(b.locator('.chat-header [data-status-user="'+me+'"] img')).toHaveCount(1);await expect.poll(()=>b.locator('.chat-header [data-status-user="'+me+'"] img').evaluate(img=>img.naturalWidth)).toBeGreaterThan(0);const box=await b.locator('.chat-header [data-status-user="'+me+'"] img').boundingBox();assert.ok(box.width<=18&&box.height<=18,'Status emoji must not inherit avatar sizing');
  await a.screenshot({path:path.join(root,'test-results/profile-photo-status.png')});await b.screenshot({path:path.join(root,'test-results/profile-status-peer.png')});
  await a.locator('#account-status-clear').click();await expect(a.locator('#account-custom-status-result')).toContainText('지웠');await expect(b.locator('.chat-header [data-status-user="'+me+'"]')).toBeHidden();
  const expiring={...users.get(me),props:{customStatus:JSON.stringify({emoji:'coffee',text:'잠깐 표시',duration:'date_and_time',expires_at:new Date(Date.now()+1200).toISOString()})}};users.set(me,expiring);broadcast(expiring);await expect(b.locator('.chat-header [data-status-user="'+me+'"]')).toBeVisible();await expect(b.locator('.chat-header [data-status-user="'+me+'"]')).toBeHidden({timeout:5000});
  await a.locator('#account-photo-reset').click();await expect(a.locator('#account-photo-status')).toContainText('기본 프로필');await expect(b.locator('img[data-avatar="'+me+'"]').first()).toHaveAttribute('src',/\/102$/);
  await a.locator('#account-custom-status-form [name=text]').fill('재로그인 후 상태');await a.locator('#account-custom-status-form [type=submit]').click();await expect(a.locator('#account-custom-status-result')).toContainText('서버에 저장');await a.locator('#account-settings-close').click();await a.locator('#logout').click();await login(a,'alice');await a.locator('.rail-bottom [data-profile="'+me+'"]').click();await a.locator('#profile-edit').click();await expect(a.locator('#account-custom-status-form [name=text]')).toHaveValue('재로그인 후 상태');
  blocked=true;await a.locator('#account-custom-status-form [name=text]').fill('저장 실패 시 유지');await a.locator('#account-custom-status-form [type=submit]').click();await expect(a.locator('#account-custom-status-result')).toContainText('비활성화');await expect(a.locator('#account-custom-status-form [name=text]')).toHaveValue('저장 실패 시 유지');assert.equal(JSON.parse(users.get(me).props.customStatus).text,'재로그인 후 상태');
  assert.ok(requests.filter(item=>/\/users\/[a-z0-9]{26}\/(?:image|status\/custom)$/.test(item.route)&&item.method!=='GET').every(item=>item.route.includes('/'+item.id+'/')));
  const account=a.locator('#account-settings-dialog'), tokenStatus=account.locator('#account-token-status');
  const tokenForm=account.locator('#account-token-form'), tokenValue=account.getByLabel('발급된 토큰 값');
  const tokenList=account.locator('#account-token-list');
  const tokenSection=account.locator('.account-token-section');
  await expect(tokenSection).not.toHaveAttribute('open','');
  await a.locator('#account-settings-close').click();
  await a.locator('#nav-settings').click();
  const tokenShortcut=a.getByRole('button',{name:/개인 액세스 토큰/});
  await expect(tokenShortcut).toBeInViewport();
  await tokenShortcut.click();
  await expect(tokenSection.locator('summary')).toBeFocused();
  await expect(tokenSection).toHaveAttribute('open','');
  await expect(account.locator('#account-token-policy')).toContainText('최대 14일');
  await expect(tokenList).toContainText('발급한 토큰이 없습니다');
  await tokenForm.getByLabel('토큰 설명').fill('업무 알림 연동');
  await tokenForm.getByLabel('만료 기간 (일)').fill('7');
  await tokenForm.getByRole('button',{name:'토큰 발급'}).click();
  await expect(tokenValue).toHaveValue(secret);
  await expect(tokenList).toContainText('업무 알림 연동');
  const listed=await a.evaluate(()=>window.messenger.listAccountTokens());
  assert.equal(Object.hasOwn(listed.tokens[0],'token'),false);
  assert.equal(JSON.stringify(listed).includes(secret),false);
  await apps[0].evaluate(({clipboard})=>{clipboard.writeText=async text=>{globalThis.copiedAccountToken=text;};});
  await account.getByRole('button',{name:'토큰 복사'}).click();
  await expect(tokenStatus).toContainText('토큰 값을 복사했습니다');
  assert.equal(await apps[0].evaluate(()=>globalThis.copiedAccountToken),secret);
  await account.getByRole('button',{name:'값 닫기'}).click();
  await expect(tokenValue).toHaveValue('');
  await assert.rejects(a.evaluate(id=>window.messenger.changeAccountToken(id,'revoke'),otherTokenId),/내 계정의 토큰만/);
  assert.ok(accountTokens.has(otherTokenId));
  a.once('dialog',dialog=>dialog.accept());
  await tokenList.getByRole('button',{name:'비활성화',exact:true}).click();
  await expect(tokenList.getByRole('button',{name:'활성화',exact:true})).toBeVisible();
  await tokenList.getByRole('button',{name:'활성화',exact:true}).click();
  await expect(tokenList.getByRole('button',{name:'비활성화',exact:true})).toBeVisible();
  a.once('dialog',dialog=>dialog.accept());
  await tokenList.getByRole('button',{name:'폐기',exact:true}).click();
  await expect(tokenList).toContainText('발급한 토큰이 없습니다');
  tokensEnabled=false;tokenPermission=false;
  await account.getByRole('button',{name:'새로고침'}).click();
  await expect(tokenForm.getByRole('button',{name:'토큰 발급'})).toBeDisabled();
  await expect(tokenStatus).toContainText('설정과 계정 권한');
  tokensEnabled=true;tokenPermission=true;tokenMaxDays=null;
  await account.getByRole('button',{name:'새로고침'}).click();
  await expect(tokenForm.getByRole('button',{name:'토큰 발급'})).toBeEnabled();
  await expect(tokenForm.getByLabel('만료 기간 (일)')).toBeHidden();
  await tokenForm.getByLabel('토큰 설명').fill('이전 서버 호환');
  await tokenForm.getByRole('button',{name:'토큰 발급'}).click();
  await expect(tokenValue).toHaveValue(secret);
  await account.getByRole('button',{name:'계정 설정 닫기'}).click();
  await expect(tokenValue).toHaveValue('');
  const notices=a.locator('#account-notifications-dialog');
  const field=name=>notices.locator(`[name="${name}"]`);
  const openNotices=async()=>{
   await a.locator('#nav-settings').click();
   await a.locator('#open-account-notifications').click();
   await expect(notices.locator('#account-notifications-form')).toBeVisible();
  };
  await openNotices();
  await expect(field('emailInterval')).toHaveValue('0');
  await expect(field('usernameKey')).toBeChecked();
  await field('emailInterval').selectOption('900');
  await field('email_threads').selectOption('mention');
  await field('desktop').selectOption('none');
  await field('push').selectOption('all');
  await field('push_status').selectOption('offline');
  await field('desktop_notification_sound').selectOption('Ripple');
  await notices.getByRole('button',{name:'미리 듣기'}).click();
  await field('keywords').fill('긴급, 배포\n서버');
  await notices.getByRole('button',{name:'알림 설정 저장'}).click();
  await expect(notices.locator('#account-notifications-status')).toContainText('저장했습니다');
  assert.deepEqual(preferences.get(me),[{user_id:me,category:'notifications',name:'email_interval',value:'900'}]);
  assert.deepEqual(users.get(me).notify_props,{
   desktop:'none',email:'true',mention_keys:'alice,긴급,배포,서버',auto_responder_message:'Preserve this setting',
   push:'all',push_status:'offline',desktop_notification_sound:'Ripple',email_threads:'mention',
  });
  assert.equal(users.get(other).notify_props,undefined);
  assert.equal(await a.evaluate(()=>unreads.alerts({id:state.selected,type:'O'},false)),false);
  await notices.getByRole('button',{name:'기기 전체에 테스트 알림 보내기'}).click();
  await expect(notices.locator('#account-notifications-test-status')).toContainText('서버에서 테스트 알림을 보냈습니다');
  assert.equal(requests.filter(request=>request.route==='/api/v4/notifications/test'&&request.id===me).length,1);
  testAvailable=false;
  await notices.getByRole('button',{name:'기기 전체에 테스트 알림 보내기'}).click();
  await expect(notices.locator('#account-notifications-test-status')).toContainText('지원하지 않습니다');
  await notices.getByRole('button',{name:'알림 설정 닫기'}).click();
  await openNotices();
  await expect(field('emailInterval')).toHaveValue('900');
  await expect(field('keywords')).toHaveValue('긴급, 배포, 서버');
  await expect(field('desktop_notification_sound')).toHaveValue('Ripple');
  await notices.getByRole('button',{name:'알림 설정 닫기'}).click();
  mailAvailable=pushAvailable=false;
  await openNotices();
  await expect(field('emailInterval')).toBeDisabled();
  await expect(field('push')).toBeDisabled();
  await expect(field('desktop')).toBeEnabled();
  await assert.rejects(a.evaluate(()=>window.messenger.saveAccountNotifications({},30)),/관리자가 활성화/);
  assert.equal(preferences.get(me)[0].value,'900');
  console.log('PASS: personal notification settings, email batching, preference scope, desktop filtering and server test notifications');
  console.log('PASS: personal access token limits, one-time reveal and copy, owner checks, deactivate/reactivate/revoke, disabled-server feedback, and older-server issuance');
  console.log('PASS: profile picture choose/cancel/preview/multipart upload/reset; Unicode status and native/custom emoji selection, expiry, name badges, two-process user updates/reconnect recovery, cached-avatar refresh, preserved peer draft/scroll, persistence and disabled-feature errors');
 }finally{for(const app of apps.reverse())await app.close();for(const socket of websocket.clients)socket.terminate();websocket.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});
