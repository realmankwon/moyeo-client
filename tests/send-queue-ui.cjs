// Fast typing with Enter: every message leaves the input at once, is delivered in order,
// and a failed message returns to the input in front of what was typed afterwards.
const {_electron:electron,expect}=require('@playwright/test');
const fs=require('node:fs/promises'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const {WebSocketServer}=require('ws');
const root=path.resolve(__dirname,'..'),id=letter=>letter.repeat(26),me=id('a'),team=id('t'),home=id('h'),secondTeam=id('u'),group=id('g');
(async()=>{
 let next=100,app,websocket,delay=300,legacyCommands=false,accessMode='none',accessChecks=0;const received=[],posts=[],commands=[],commandQueries=[];
 const rooms=[{id:home,team_id:team,type:'O',name:'home',display_name:'홈',last_post_at:Date.now()-1000,total_msg_count:0},
  {id:group,team_id:'',type:'G',name:'group',display_name:'그룹 대화 검증',last_post_at:0,total_msg_count:0}];
 const catalogs={ '/hooks/incoming':new Map(), '/hooks/outgoing':new Map(), '/commands':new Map(), '/bots':new Map() };
 const token='integration-fixture-token',botTokens=new Map();
 const server=http.createServer(async(req,res)=>{
  let raw='';for await(const part of req)raw+=part;const body=raw?JSON.parse(raw):{},url=new URL(req.url,'http://fixture'),route=url.pathname.replace('/api/v4','');res.setHeader('Content-Type','application/json');let data={};
  const base=Object.keys(catalogs).find(key=>route===key||route.startsWith(key+'/'));
  if(route==='/users/login'){res.setHeader('Token','fixture');data={id:me,username:'tester'};}
  else if(route==='/users/me')data={id:me,username:'tester',roles:'system_user'};
  else if(route==='/users/me/channels')data=rooms;
  else if(route==='/users/me/teams')data=[{id:team,display_name:'테스트'},{id:secondTeam,display_name:'두 번째'}];
  else if(route===`/users/${me}/teams/members`)data=[{team_id:team,user_id:me,roles:'team_user'},{team_id:secondTeam,user_id:me,roles:'custom_team_member'}];
  else if(route==='/config/client')data={Version:'11.5.1',EnableIncomingWebhooks:'true',EnableOutgoingWebhooks:'true',EnableCommands:'true',EnableBotAccountCreation:'true'};
  else if(route==='/roles/names'){
   accessChecks++;
   const permissions={
    system_user:accessMode==='all'?['read_bots','manage_bots','create_bot']:[],
    team_user:accessMode==='all'?['view_team','manage_own_incoming_webhooks','manage_own_outgoing_webhooks','manage_own_slash_commands']:['view_team','use_slash_commands'],
    custom_team_member:accessMode==='command'?['view_team','manage_own_slash_commands']:['view_team'],
   };
   data=body.map(name=>({name,permissions:permissions[name]||[]}));
  }
  else if(route==='/users/me/preferences'||route==='/emoji')data=[];
  else if(route==='/users/ids')data=body.map(key=>({id:key,username:'tester'}));
  else if(route==='/users/autocomplete')data={users:[{id:me,username:'tester'}]};
  else if(route===`/teams/${team}/commands/autocomplete_suggestions`){
   const query=Object.fromEntries(url.searchParams);commandQueries.push(query);
   const options=[{Complete:'help',Suggestion:'help',Description:'도움말 <img>'},{Complete:'ops',Suggestion:'ops',Hint:'[작업]',Description:'팀 명령어'}];
   if(legacyCommands){res.statusCode=404;data={message:'Unsupported endpoint'};}
   else data=query.user_input.startsWith('/ops ')?[{Complete:'ops report',Suggestion:'report',Description:'팀 보고서'}]:options.filter(item=>('/'+item.Complete).startsWith(query.user_input));
  }
  else if(route===`/teams/${team}/commands/autocomplete`)data=[{trigger:'help',auto_complete:true,auto_complete_desc:'도움말'},{trigger:'hidden',auto_complete:false}];
  else if(route===`/teams/${secondTeam}/commands/autocomplete_suggestions`){
   const input=url.searchParams.get('user_input');
   data='/cowork'.startsWith(input)?[{Complete:'cowork',Suggestion:'cowork',Hint:'[your request]',Description:'Team Cowork'}]:[];
  }
  else if(route==='/commands/execute'&&req.method==='POST'){
   commands.push(body);
   if(body.command==='/not-allowed'){res.statusCode=403;data={message:'실행 권한이 없습니다.'};}
   else {
    const post={id:String(next++).padStart(26,'0'),channel_id:body.channel_id,user_id:me,message:'명령어 결과 '+body.command,create_at:Date.now(),root_id:body.root_id||''};
    for(const socket of websocket.clients) socket.send(JSON.stringify({event:'ephemeral_message',seq:socket.sequence++,data:{post:JSON.stringify(post)}}));
    data={response_type:'ephemeral',text:post.message};
   }
  }
  else if(base){
   const [key,action]=route.slice(base.length+1).split('/'),catalog=catalogs[base],item=catalog.get(key);
   if(req.method==='GET'&&!key){
    if(base==='/commands' && url.searchParams.get('custom_only')!=='true'){res.statusCode=400;data={message:'custom_only used incorrectly'};}
    else data=[...catalog.values()];
   }else if(req.method==='POST'&&!key){
    const id=String(next++).padStart(26,'0');
    data={...body,[base==='/bots'?'user_id':'id']:id,token};catalog.set(id,data);
   }else if(!item){res.statusCode=404;data={message:'not found'};}
   else if(req.method==='GET')data=item;
   else if(req.method==='PUT'&&!action){Object.assign(item,body);data=item;}
   else if(action==='regen_token'&&req.method===(base==='/commands'?'PUT':'POST'))data={token:'rotated-fixture-token'};
   else if(req.method==='POST'&&['enable','disable'].includes(action)){item.delete_at=action==='disable'?Date.now():0;data=item;}
   else if(req.method==='DELETE')catalog.delete(key);
   else{res.statusCode=405;data={message:'invalid method'};}
  }
  else if(/^\/users\/[a-z0-9]{26}\/tokens$/.test(route)){
   const user=route.split('/')[2];
   if(req.method==='GET')data=[...botTokens.values()].filter(item=>item.user_id===user);
   else {const id=String(next++).padStart(26,'0');data={id,user_id:user,is_active:true,description:body.description,token};botTokens.set(id,data);}
  }
  else if(route==='/users/tokens/revoke')botTokens.delete(body.token_id);
  else if(route.startsWith('/users/tokens/'))data=botTokens.get(route.split('/').at(-1));
  else if(route==='/posts'&&req.method==='POST'){
   received.push(body.message);await new Promise(resolve=>setTimeout(resolve,delay));
   if(body.message.startsWith('실패')){res.statusCode=500;data={message:'fixture failure: '+body.message};}
   else{const item={id:String(next++).padStart(26,'0'),channel_id:home,user_id:me,message:body.message,create_at:Date.now()};posts.push(item);data=item;}
  }
  else if(route.endsWith('/posts')){const items=posts.filter(item=>route.includes(item.channel_id));data={order:items.map(item=>item.id),posts:Object.fromEntries(items.map(item=>[item.id,item]))};}
  else if(route==='/channels/members/me/view')data={status:'OK',last_viewed_at_times:{[home]:Date.now()}};
  else if(route.endsWith('/pinned'))data={posts:{}};
  else if(route.endsWith('/reactions'))data=[];
  else if(route==='/channels/'+home)data=rooms[0];
  res.end(JSON.stringify(data));
 });
 websocket=new WebSocketServer({server});websocket.on('connection',socket=>{socket.sequence=0;socket.on('message',bytes=>{const value=JSON.parse(bytes);if(value.action==='authentication_challenge')socket.send(JSON.stringify({event:'hello',data:{},broadcast:{},seq:socket.sequence++}));else if(value.action==='ping')socket.send(JSON.stringify({seq_reply:value.seq,status:'OK'}));});});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{
  await fs.mkdir(path.join(root,'test-results'),{recursive:true});
  const profile=await fs.mkdtemp(path.join(root,'test-results/send-queue-')),env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
  app=await electron.launch({args:[root,'--user-data-dir='+profile],env,timeout:30000});const page=await app.firstWindow();page.setDefaultTimeout(15000);
  await app.evaluate(({safeStorage,Tray})=>{safeStorage.isAsyncEncryptionAvailable=async()=>true;safeStorage.encryptStringAsync=async text=>Buffer.from('fixture:'+text);safeStorage.decryptStringAsync=async value=>({result:value.toString().slice(8),shouldReEncrypt:false});Tray.prototype.displayBalloon=function(){};});
  await page.locator('[name=server]').fill('127.0.0.1:'+server.address().port);await page.locator('[name=login]').fill('tester');await page.locator('[name=password]').fill('fixture');await page.getByRole('button',{name:'연결하기',exact:true}).click();
  await page.locator('#nav-chats').click();
  await expect(page.locator('.chat-header h2')).toHaveText('홈');
  const input=page.locator('#message-input'),bubbles=page.locator('.message.self .bubble');await input.click();
  const burst=async words=>{for(const word of words){await page.keyboard.type(word,{delay:10});await page.keyboard.press('Enter');}};

  // Slow server: three messages typed before the first answer arrives.
  await burst(['first','second','third']);
  await expect(input).toHaveValue('');
  await expect.poll(()=>received.join('|')).toBe('first|second|third');
  await expect(bubbles).toHaveText(['first','second','third']);

  // Fast server: the same burst must not glue messages together either.
  delay=0;received.length=0;await burst(['넷','다섯','여섯']);
  await expect.poll(()=>received.join('|')).toBe('넷|다섯|여섯');await expect(input).toHaveValue('');
  await expect(bubbles).toHaveText(['first','second','third','넷','다섯','여섯']);

  // A failed message comes back in front of what was typed while it was being sent.
  delay=300;received.length=0;await page.keyboard.type('실패할 글',{delay:10});await page.keyboard.press('Enter');
  await expect(input).toHaveValue('');await page.keyboard.type('이어서 쓰던 글',{delay:10});
  await expect(input).toHaveValue('실패할 글\n이어서 쓰던 글');await expect(page.locator('#toast')).toContainText('전송하지 못했습니다');
  assert.deepEqual(received,['실패할 글']);await expect(bubbles).toHaveCount(6);

  const ime = await page.context().newCDPSession(page);
  const compose = text => ime.send('Input.imeSetComposition', {text, selectionStart: text.length, selectionEnd: text.length});
  const commit = text => ime.send('Input.insertText', {text});
  const confirmComposition = () => input.evaluate(box => box.dispatchEvent(new KeyboardEvent('keydown', {
   key: 'Process', code: 'Enter', isComposing: true, bubbles: true, cancelable: true,
  })));
  received.length = 0;
  await input.fill('앞선 메시지');
  await page.keyboard.press('Enter');
  await compose('ㅎ');
  await expect(bubbles.last()).toHaveText('앞선 메시지');
  await compose('한');
  await expect(input).toHaveValue('한');
  // macOS Korean IME may deliver a second Enter keydown after committing the same key press.
  await input.evaluate(box => {
   window.imeEnterTrace = [];
   for (const type of ['keydown', 'keyup', 'compositionend']) {
    window.addEventListener(type, event => {
     if (event.target !== box || window.imeEnterTrace.length >= 12) return;
     const { key, code, keyCode, isComposing, timeStamp } = event;
     window.imeEnterTrace.push({ type, key, code, keyCode, isComposing, timeStamp });
    }, true);
   }
  });
  await confirmComposition();
  await commit('한글');
  await expect(input).toHaveValue('', { timeout: 1000 });

  // The duplicate keydown must not submit what was typed after the first message left.
  await page.keyboard.insertText('새 초안');
  await page.keyboard.press('Enter');
  try { await expect(input).toHaveValue('새 초안'); }
  catch (error) { console.error('IME event trace', await page.evaluate(() => window.imeEnterTrace)); throw error; }
  await expect.poll(() => received.join('|')).toBe('앞선 메시지|한글');
  await page.keyboard.press('Enter');
  await expect(bubbles.last()).toHaveText('새 초안');

  // A late duplicate can also arrive while the next Hangul character is being composed.
  await compose('다음');
  await confirmComposition();
  await commit('다음 메시지');
  await compose('또');
  await confirmComposition();
  await commit('또 다른 초안');
  await expect(input).toHaveValue('또 다른 초안');
  await expect(bubbles.last()).toHaveText('다음 메시지');
  await page.keyboard.press('Enter');
  await expect(bubbles.last()).toHaveText('또 다른 초안');

  // A non-Hangul IME may use Enter to accept a conversion candidate.
  await compose('に');
  await confirmComposition();
  await commit('日本語');
  await input.evaluate(box => box.dispatchEvent(new KeyboardEvent('keyup', { key: 'Process', bubbles: true })));
  await expect(input).toHaveValue('日本語');
  await page.keyboard.press('Enter');
  await expect(input).toHaveValue('', { timeout: 1000 });
  await expect(bubbles.last()).toHaveText('日本語');

  // Even if candidate confirmation omits keyup, typing again starts a new key sequence.
  await compose('に');
  await confirmComposition();
  await commit('日本語');
  await page.keyboard.press('Space');
  await page.keyboard.insertText('전송');
  await page.keyboard.press('Enter');
  await expect(input).toHaveValue('', { timeout: 1000 });
  await expect(bubbles.last()).toHaveText('日本語 전송');

  await compose('に');
  await confirmComposition();
  await commit('日本語');
  await page.waitForTimeout(300);
  await page.keyboard.press('Enter');
  await expect(input).toHaveValue('', { timeout: 1000 });
  await expect.poll(() => received.length).toBe(8);

  received.length = 0;
  await input.fill('실패한 이전 메시지');
  await page.keyboard.press('Enter');
  await compose('나');
  await expect(page.locator('#toast')).toContainText('fixture failure: 실패한 이전 메시지');
  await expect(input).toHaveValue('나');
  await compose('다');
  await commit('다음 글');
  await expect(input).toHaveValue('실패한 이전 메시지\n다음 글');
  await page.keyboard.insertText(' 이어서');
  await expect(input).toHaveValue('실패한 이전 메시지\n다음 글 이어서');
  assert.deepEqual(received, ['실패한 이전 메시지']);
  await ime.detach();

  // Slash suggestions use the current team and reply context, then run via /commands/execute.
  received.length=0;
  const popup=page.getByRole('listbox',{name:'슬래시 명령어'});
  await input.fill('/');
  await expect(popup.getByRole('option')).toHaveCount(2);
  await expect(popup.getByRole('option',{name:/help/})).toContainText('도움말 <img>');
  await expect(popup.locator('img')).toHaveCount(0);
  await input.press('ArrowDown');
  await expect(popup.getByRole('option',{name:/ops/})).toHaveAttribute('aria-selected','true');
  await input.press('Tab');
  await expect(input).toHaveValue('/ops ');
  await popup.getByRole('option',{name:/report/}).click();
  await expect(input).toHaveValue('/ops report ');
  await page.getByRole('button',{name:'전송',exact:true}).click();
  await expect(page.locator('.message.ephemeral')).toContainText('명령어 결과 /ops report');
  assert.deepEqual(commands[0],{channel_id:home,team_id:team,command:'/ops report'});

  const original=posts[0];
  await page.locator(`[data-message-id="${original.id}"] .bubble`).click({button:'right'});
  await page.getByRole('menuitem',{name:'답장',exact:true}).click();
  await input.fill('/help');
  await expect(popup).toBeVisible();
  await input.press('Escape');
  await expect(popup).toBeHidden();
  await expect(input).toBeVisible();
  await input.press('End');
  await expect(popup).toBeVisible();
  await input.press('Enter');
  await expect.poll(()=>commands.length).toBe(2);
  assert.deepEqual(commands[1],{channel_id:home,team_id:team,root_id:original.id,command:'/help'});
  assert.ok(commandQueries.some(query=>query.user_input==='/help'&&query.channel_id===home&&query.root_id===original.id));

  await input.fill('/not-allowed');
  await input.press('Enter');
  await expect(page.locator('#toast')).toContainText('실행 권한이 없습니다.');
  await expect(input).toHaveValue('/not-allowed');
  assert.deepEqual(received,[]);

  legacyCommands=true;
  await input.fill('/H');
  await expect(popup.getByRole('option')).toHaveCount(1);
  await expect(popup.getByRole('option')).toContainText('help');
  await input.fill('@te');
  const mentions=page.getByRole('listbox',{name:'계정 추천'});
  await expect(mentions.getByRole('option')).toContainText('@tester');
  await expect(popup).toBeHidden();
  await input.press('Tab');
  await expect(input).toHaveValue('@tester ');

  await page.locator(`[data-channel="${group}"]`).click();
  await input.fill('/cow');
  await expect(page.locator('#command-lookup-status')).toContainText('테스트 팀에 일치하는 자동완성 명령어가 없습니다');
  await page.getByRole('combobox',{name:'명령어 팀'}).selectOption(secondTeam);
  await expect(popup.getByRole('option')).toContainText('cowork');
  await input.press('Tab');
  await input.press('Enter');
  await expect.poll(()=>commands.length).toBe(4);
  assert.deepEqual(commands[3],{channel_id:group,team_id:secondTeam,command:'/cowork'});
  await page.locator(`[data-channel="${home}"]`).click();

  const openSettings=()=>page.locator('#nav-settings').click();
  const shortcut=page.getByRole('button',{name:/통합 관리/});
  const dialog=page.getByRole('dialog',{name:'통합 관리',exact:true});
  await openSettings();
  await expect.poll(()=>accessChecks).toBeGreaterThan(0);
  assert.deepEqual(await page.evaluate(()=>window.messenger.integrationAccess()),{teams:{incoming:[],outgoing:[],commands:[]},bots:false,botCreate:false,botManage:false});
  await expect(shortcut).toHaveCount(0);
  await page.locator('#settings-dialog').press('Escape');

  accessMode='command';
  await openSettings();
  await shortcut.click();
  await expect(dialog.getByRole('button',{name:'슬래시 명령어',exact:true})).toBeVisible();
  await expect(dialog.getByRole('button',{name:'들어오는 웹훅',exact:true})).toHaveCount(0);
  await expect(dialog.getByRole('button',{name:'봇 계정',exact:true})).toHaveCount(0);
  await expect(dialog.getByRole('combobox',{name:'팀',exact:true})).toHaveValue(secondTeam);
  await expect(dialog.getByRole('combobox',{name:'팀',exact:true}).locator('option')).toHaveCount(1);
  await dialog.getByRole('button',{name:'통합 관리 닫기',exact:true}).click();

  accessMode='all';
  await openSettings();
  await shortcut.click();
  const form=dialog.locator('#integration-form');
  const add=()=>dialog.getByRole('button',{name:'추가',exact:true}).click();
  const save=()=>form.getByRole('button',{name:'서버에 저장'}).click();
  await add();
  await form.getByLabel('표시 이름',{exact:true}).fill('Fixture Incoming');
  await form.getByLabel('수신 채널').selectOption(home);
  await save();
  await expect(dialog.getByLabel('웹훅 주소',{exact:true})).toHaveValue(/\/hooks\/[a-z0-9]{26}$/);
  assert.equal([...catalogs['/hooks/incoming'].values()][0].channel_locked,true);

  await dialog.getByRole('button',{name:'나가는 웹훅',exact:true}).click();
  await add();
  await form.getByLabel('표시 이름',{exact:true}).fill('Fixture Outgoing');
  await form.getByLabel('실행 키워드 · 한 줄에 하나').fill('cowork\nhelp');
  await form.getByLabel('콜백 주소 · 한 줄에 하나').fill('https://example.test/callback');
  await save();
  await expect(dialog.getByText('Fixture Outgoing')).toBeVisible();
  assert.deepEqual([...catalogs['/hooks/outgoing'].values()][0].trigger_words,['cowork','help']);

  await dialog.getByRole('button',{name:'슬래시 명령어',exact:true}).click();
  await add();
  await form.getByLabel('실행 키워드 · 슬래시 제외').fill('cowork');
  await form.getByLabel('콜백 주소').fill('https://example.test/command');
  await form.getByLabel('자동완성 사용법').fill('[your request]');
  await save();
  await expect(dialog.getByText('자동완성 켜짐')).toBeVisible();
  assert.equal([...catalogs['/commands'].values()][0].auto_complete_hint,'[your request]');
  const listed=await page.evaluate(team=>window.messenger.manageIntegration('commands','list',{team}),team);
  assert.equal(listed.items.length,1);
  assert.ok(!JSON.stringify(listed).includes(token));
  await dialog.getByRole('button',{name:'수정',exact:true}).click();
  await form.getByLabel('채팅창 자동완성에 표시').uncheck();
  await save();
  await expect(dialog.getByText('자동완성 꺼짐')).toBeVisible();
  page.once('dialog',box=>box.accept());
  await dialog.getByRole('button',{name:'토큰 재생성',exact:true}).click();
  await expect(dialog.getByLabel('새 연동 토큰')).toHaveValue('rotated-fixture-token');
  page.once('dialog',box=>box.accept());
  await dialog.getByRole('button',{name:'삭제',exact:true}).click();
  await expect(dialog.getByText('등록된 항목이 없습니다.')).toBeVisible();
  assert.equal(catalogs['/commands'].size,0);

  await dialog.getByRole('button',{name:'봇 계정',exact:true}).click();
  await add();
  await form.getByLabel('봇 사용자 이름').fill('cowork-bot');
  await save();
  await dialog.getByRole('button',{name:'토큰 관리',exact:true}).click();
  await dialog.getByLabel('토큰 설명',{exact:true}).fill('Fixture bot credential');
  await dialog.getByRole('button',{name:'토큰 발급',exact:true}).click();
  await expect(dialog.getByLabel('발급된 봇 액세스 토큰')).toHaveValue(token);
  assert.equal(botTokens.size,1);
  page.once('dialog',box=>box.accept());
  await dialog.getByRole('button',{name:'폐기',exact:true}).click();
  await expect(dialog.getByText('발급한 토큰이 없습니다.')).toBeVisible();
  assert.equal(botTokens.size,0);
  await dialog.getByRole('button',{name:'통합 관리 닫기',exact:true}).click();
  await expect(page.locator('#integration-secret input')).toHaveCount(0);
  accessMode='none';
  const previousChecks=accessChecks;
  await openSettings();
  await expect.poll(()=>accessChecks).toBeGreaterThan(previousChecks);
  await expect(shortcut).toHaveCount(0);
  console.log('Send queue, IME, slash commands, and role-scoped Mattermost integrations UI checks passed.');
 }finally{await app?.close().catch(()=>{});for(const socket of websocket.clients)socket.terminate();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exit(1);});
