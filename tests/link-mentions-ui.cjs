const {_electron:electron,expect}=require('@playwright/test'),fs=require('node:fs/promises'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict'),{WebSocketServer}=require('ws');
const root=path.resolve(__dirname,'..'),me='a'.repeat(26),other='b'.repeat(26),outside='f'.repeat(26),room='c'.repeat(26),late='d'.repeat(26),rich='e'.repeat(26),mention='g'.repeat(26);
const mail='h'.repeat(26),webmail='https://mail.example.org/',tracker='https://tracking.example.org/redirect?mail=fixture',logo='https://cdn.example.org/logo.png';
const mailSubject='[채용 안내] 새 추천 인재가 도착했어요';
const fullMail='i'.repeat(26),fullSubject='[검증] 본문 전체';
const fullMessage=[
 '#### 📩 새 메일 수신', '**발신:** "채용 알림" &lt;jobs@\u200bexample\\.org&gt;', '**제목:** \\[검증\\] 본문 전체', '',
 '**본문**', '# 지원자 안내', '', '첫 문단의 **강조**와 _기울임_.', '',
 '| 이름 | 경력 |', '| --- | --- |', '| 김OO | 1년 |', '| 이OO | 2년 |', '',
 '- 서류 확인', '- 인터뷰 진행', '', '> 이전 메일에 대한 답변입니다.',
 '>', '> ', '> ', '> **Subject :** 전달된 안내', '>', '>', '>',
 '> **Date :** 2026-11-27', '>', '>', '> **From :** 담당자 &lt;test@\u200bexample\\.org&gt;',
 '> ', '> ', '> 전달된 첫 문단입니다.', '>', '>', '> 전달된 마지막 문단입니다.', '',
 '답장 후속 문단', '', '> ', '> ', '',
 '안내 자료 확인', 'https&#58;//example\\.org/a', '&lt;img src=x onerror=evil&gt; @\u200bhere',
 ...Array.from({length:8},(_,index)=>('추가 본문 '+(index+1)+' ').repeat(15).trim()),
 '요약에서 사라졌던 마지막 문장',
].join('\n');
const mailMessage=[
 '#### 📩 새 메일 수신', '**발신:** "채용 알림" <jobs@example.org>', '**제목:** '+mailSubject, '**일시:** 2026-11-27 10:00:49', '',
 '**미리보기**', '> 채용팀', '', `> [${logo}]${tracker}`, '',
 `> 말풍선 이미지 [${logo}?v=1]동종 업계에서 주목하는 인재를 모았어요.`,
 '> 추천 인재 3명 <채용팀 드림>', '> [https://media.giphy.com/media/Example/200.gif]', '', `[웹메일에서 열기](${webmail})`,
].join('\n');
(async()=>{let app,releasePreview;const gate=new Promise(resolve=>releasePreview=resolve),requests=[],errors=[],png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aVRsAAAAASUVORK5CYII=','base64'),now=Date.now();const users=new Map([[me,{id:me,username:'alice',nickname:'앨리스',roles:'system_user',props:{}}],[other,{id:other,username:'bob.smith',nickname:'밥',roles:'system_user',props:{}}],[outside,{id:outside,username:'outside',nickname:'외부 사용자',email:'outside@example.org',roles:'system_user',props:{}}]]);
 const embed=(url,title,image)=>({embeds:[{type:'opengraph',url,data:{title,description:'문서 설명입니다.',site_name:'Example 문서',images:image?[{url:image}]:[]}}]});
 const posts=[{id:late,channel_id:room,user_id:other,message:'https://example.org/late',create_at:now-600000},...Array.from({length:25},(_,i)=>({id:String(1000+i).padStart(26,'0'),channel_id:room,user_id:other,message:'검증 메시지 '+i,metadata:{embeds:[]},create_at:now-580000+i*15000})),{id:rich,channel_id:room,user_id:other,message:'자료 https://example.org/article',metadata:embed('https://example.org/article','문서 제목 <img onerror=evil>','/api/v4/image?url=https%3A%2F%2Fcdn.example.org%2Fcover.png'),create_at:now-2000},{id:mention,channel_id:room,user_id:other,message:'**@alice** (@bob.smith) @outside @here mail@example.com `@code` https://preview.example.org/@path',metadata:{embeds:[]},create_at:now-1000}];
 posts.push({id:mail,channel_id:room,user_id:me,message:mailMessage,metadata:embed(logo,'메일 로고',logo),create_at:now});
 posts.push({id:fullMail,channel_id:room,user_id:me,message:fullMessage,metadata:embed(logo,'메일 로고',logo),create_at:now+10});
 const server=http.createServer(async(req,res)=>{const parts=[];for await(const part of req)parts.push(part);const body=parts.length?JSON.parse(Buffer.concat(parts).toString()):{},url=new URL(req.url,'http://fixture'),route=url.pathname;requests.push({route,method:req.method,url:url.search,auth:!!req.headers.authorization});res.setHeader('Content-Type','application/json');let value={};
  if(route==='/api/v4/users/login'){res.setHeader('Token','fixture');value=users.get(me);}else if(route==='/api/v4/users/me')value=users.get(me);else if(route==='/api/v4/users/me/channels')value=[{id:room,name:'test',display_name:'링크·멘션 검증',type:'O'}];else if(route==='/api/v4/users/me/teams'||route==='/api/v4/users/me/preferences'||route==='/api/v4/emoji')value=[];
  else if(route==='/api/v4/users/ids')value=body.map(id=>users.get(id));
  else if(route==='/api/v4/users/username/outside')value=users.get(outside);
  else if(route==='/api/v4/channels/'+room+'/posts')value={order:posts.map(post=>post.id),posts:Object.fromEntries(posts.map(post=>[post.id,post]))};
  else if(route==='/api/v4/posts/'+late){await gate;value={...posts[0],metadata:embed('https://example.org/late','나중에 받은 미리보기','https://cdn.example.org/late.png')};}
  else if(route==='/public-page'){assert.equal(req.headers.authorization,undefined);assert.equal(req.headers.cookie,undefined);res.setHeader('Content-Type','text/html; charset=utf-8');return res.end('<html><head><title>공개 문서 &amp; 자료</title><meta name="twitter:image" content="/cover.png"></head></html>');}
  else if(route==='/public-cover'){assert.equal(req.headers.authorization,undefined);res.setHeader('Content-Type','image/png');return res.end(png);}
  else if(route==='/api/v4/image'){assert.equal(req.headers.authorization,'Bearer fixture');res.setHeader('Content-Type','image/png');return res.end(png);}
  else if(route.endsWith('/image')){res.setHeader('Content-Type','image/png');return res.end(png);}
  else if(route.endsWith('/reactions'))value=[];
  else if(route.startsWith('/api/v4/users/')&&route.endsWith('/status'))value={status:'online'};
  else if(route.startsWith('/api/v4/users/'))value=users.get(route.split('/')[4]);
  res.end(JSON.stringify(value));
 });const websocket=new WebSocketServer({server});websocket.on('connection',socket=>{socket.sequence=0;socket.on('message',raw=>{const value=JSON.parse(raw);if(value.action==='authentication_challenge')socket.send(JSON.stringify({event:'hello',seq:socket.sequence++,data:{}}));else if(value.action==='ping')socket.send(JSON.stringify({seq_reply:value.seq,status:'OK'}));});});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{const profile=await fs.mkdtemp(path.join(root,'test-results/link-mentions-profile-')),env={...process.env};delete env.ELECTRON_RUN_AS_NODE;app=await electron.launch({args:[root,'--user-data-dir='+profile],env});const page=await app.firstWindow();page.on('pageerror',error=>errors.push(error.message));await app.evaluate(({safeStorage,Tray,shell})=>{safeStorage.isAsyncEncryptionAvailable=async()=>true;safeStorage.encryptStringAsync=async value=>Buffer.from('fixture:'+value);safeStorage.decryptStringAsync=async value=>({result:value.toString().slice(8),shouldReEncrypt:false});Tray.prototype.displayBalloon=function(){};globalThis.__openedLinks=[];shell.openExternal=async url=>{globalThis.__openedLinks.push(url);};});
  await app.evaluate((_electron,port)=>{const https=process.getBuiltinModule('node:https'),http=process.getBuiltinModule('node:http'),get=https.get;https.get=(url,options,callback)=>url.hostname==='preview.example.org'?http.get('http://127.0.0.1:'+port+(url.pathname==='/cover.png'?'/public-cover':'/public-page'),{headers:options.headers,signal:options.signal},callback):get(url,options,callback);},server.address().port);
  await page.locator('[name=server]').fill('http://127.0.0.1:'+server.address().port);await page.locator('[name=login]').fill('alice');await page.locator('[name=password]').fill('fixture');await page.locator('#remember-login').uncheck();await page.getByRole('button',{name:'연결하기',exact:true}).click();await expect(page.locator('#messages [data-message-id]')).toHaveCount(posts.length);
  const article=id=>page.locator('[data-message-id="'+id+'"]');await expect(article(rich).locator('.message-link-preview strong')).toHaveText('문서 제목 <img onerror=evil>');await expect(article(rich).locator('img[onerror]')).toHaveCount(0);await expect.poll(()=>article(rich).locator('.link-preview-image img').evaluate(image=>image.naturalWidth)).toBeGreaterThan(0);assert.ok(requests.some(req=>req.route==='/api/v4/image'&&req.auth));
  await expect(article(mention).locator('[data-user-mention=alice]')).toHaveClass(/mention-me/);await expect(article(mention).locator('[data-user-mention]')).toHaveCount(3);await expect(article(mention).locator('.mention-group')).toHaveText('@here');
  await article(mention).locator('.message-link-preview').scrollIntoViewIfNeeded();await expect(article(mention).locator('.message-link-preview strong')).toHaveText('공개 문서 & 자료');await expect.poll(()=>article(mention).locator('.link-preview-image img').evaluate(image=>image.naturalWidth)).toBeGreaterThan(0);
  const anchor=article(posts[12].id);await anchor.evaluate(node=>node.scrollIntoView({block:'start'}));await page.locator('#messages').hover();await page.mouse.wheel(0,-2);await page.waitForTimeout(100);const before=await anchor.evaluate(node=>node.getBoundingClientRect().top);releasePreview();await expect(article(late).locator('.message-link-preview strong')).toHaveText('나중에 받은 미리보기');await page.waitForTimeout(100);assert.ok(Math.abs((await anchor.evaluate(node=>node.getBoundingClientRect().top))-before)<3,'Late preview must preserve older-message scroll position');
  await article(rich).locator('.message-link-preview').click();assert.deepEqual(await app.evaluate(()=>globalThis.__openedLinks),['https://example.org/article']);await article(mention).locator('[data-user-mention=outside]').click();await expect(page.locator('#profile-dialog')).toBeVisible();await expect(page.locator('#profile-dialog')).toContainText('외부 사용자');await page.locator('#profile-close').click();assert.equal(requests.filter(req=>req.route==='/api/v4/users/username/outside').length,1);
  const mailCard=article(mail).locator('.mail-notice');await expect(mailCard.getByRole('heading')).toHaveText(mailSubject);await expect(mailCard.locator('.mail-notice-meta')).toContainText('jobs@example.org');
  await expect(mailCard.locator('.mail-notice-excerpt')).toHaveText('채용팀 동종 업계에서 주목하는 인재를 모았어요. 추천 인재 3명 <채용팀 드림>');
  await expect(article(mail).locator('.message-link-preview, .inline-remote-gif, [data-link]')).toHaveCount(0);await expect(page.locator('.row-preview')).toHaveText(fullSubject);
  await expect(article(mail).locator('.bubble')).toHaveCSS('background-color','rgba(0, 0, 0, 0)');
  const fullCard=article(fullMail).locator('.mail-notice'),body=fullCard.locator('.mail-notice-body');
  await expect(fullCard.getByRole('heading')).toHaveText(fullSubject);
  await expect(fullCard.locator('.mail-notice-meta')).toContainText('jobs@example.org');
  await expect(body.locator('.message-heading')).toHaveText('지원자 안내');
  await expect(body.locator('strong').getByText('강조',{exact:true})).toHaveCount(1);
  await expect(body.locator('em')).toHaveText('기울임');
  await expect(body.getByRole('row')).toHaveCount(3);
  await expect(body.getByRole('cell',{name:'2년'})).toBeVisible();
  await expect(body.locator('.message-list-item')).toHaveCount(2);
  const quote=body.locator('blockquote');
  await expect(quote).toHaveCount(1);
  assert.equal(await quote.textContent(), '이전 메일에 대한 답변입니다.\n\nSubject : 전달된 안내\nDate : 2026-11-27\nFrom : 담당자 <test@example.org>\n\n전달된 첫 문단입니다.\n\n전달된 마지막 문단입니다.');
  await expect(quote).not.toContainText('답장 후속 문단');
  const priorTheme=await page.evaluate(()=>document.documentElement.dataset.theme);
  await page.evaluate(()=>{document.documentElement.dataset.theme='dark';});
  await quote.screenshot({path:path.join(root,'test-results/mail-forwarded-dark.png')});
  await page.evaluate(theme=>{if(theme)document.documentElement.dataset.theme=theme;else delete document.documentElement.dataset.theme;},priorTheme);
  await expect(body).toContainText('https://example.org/a');
  await expect(body).toContainText('<img src=x onerror=evil> @here');
  await expect(body).toContainText('요약에서 사라졌던 마지막 문장');
  await expect(body).toHaveCSS('overflow','visible');
  await expect(article(fullMail).locator('.message-link-preview, .inline-remote-gif, img[onerror], [data-link], .message-mention')).toHaveCount(0);
  await fullCard.screenshot({path:path.join(root,'test-results/mail-notice.png')});
  // Real-time message edits replace the preview with data for the new URL.
  posts.find(post=>post.id===rich).message='수정 https://example.org/updated';posts.find(post=>post.id===rich).metadata=embed('https://example.org/updated','수정된 미리보기','https://cdn.example.org/updated.png');for(const socket of websocket.clients)socket.send(JSON.stringify({event:'post_edited',seq:socket.sequence++,data:{post:JSON.stringify(posts.find(post=>post.id===rich))}}));
  await expect(article(rich).locator('.message-link-preview strong')).toHaveText('수정된 미리보기');await expect(article(rich).locator('.message-link-preview')).toHaveAttribute('data-link','https://example.org/updated');assert.equal(requests.filter(req=>req.route==='/api/v4/posts/'+late).length,1,'Hydrated metadata is reused across rerenders');
  await article(rich).evaluate(node=>node.scrollIntoView({block:'center'}));await page.screenshot({path:path.join(root,'test-results/link-previews-mentions.png')});assert.equal(requests.filter(req=>req.route==='/public-page').length,1,'Public preview is reused across rerenders');assert.deepEqual(errors,[]);console.log('PASS: public-page fallback title and thumbnail, server metadata link cards and authenticated proxy images, safe title text, delayed metadata cache, stable older scroll, external navigation, self/group mentions, profile lookup and real-time edited links');
 }finally{releasePreview();if(app)await app.close();for(const socket of websocket.clients)socket.terminate();websocket.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});
