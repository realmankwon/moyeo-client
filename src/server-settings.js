const serverSettings=(()=>{
 let ticket=0;
 const clean=error=>error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/,'');
 const sections=[['users','사용자·역할 관리','사용자 검색, 관리자 역할 부여, 계정 활성화·세션·팀 관리'],['channels','채널 관리','공개·비공개 변경, 보관, 멤버 추가·제거와 채널 역할'],['storage','파일 저장소','서버의 로컬 디렉터리·S3 저장소·첨부 크기 설정'],['smtp','SMTP 메일','서버 메일 호스트·인증·TLS 설정과 테스트 메일'],['teams','팀 관리','서버의 팀과 멤버 관리'],['permissions','권한 설정','서버가 제공하는 역할·권한 정책'],['logs','서버 로그','운영 로그 확인'],['license','에디션·라이선스','서버 에디션과 사용 가능한 기능'],['web','웹 서버','사이트 주소와 서버 연결 설정']];
 function mount(dialog){if(!state.me||state.demo)return;const epoch=state.generation;const intro=$('.dialog-intro',dialog);intro.textContent='이 기기와 계정의 설정을 관리합니다.';
 intro.insertAdjacentHTML('afterend',`
   <section class="settings-scopes settings-scope-actions">
     <button type="button" class="secondary" id="open-account-tokens">
       <span><strong>개인 액세스 토큰</strong><small>내 계정의 토큰 발급·관리</small></span>
       <span class="account-token-shortcut-arrow" aria-hidden="true">›</span>
     </button>
     <button type="button" class="secondary" id="open-account-settings"><strong>내 계정 설정</strong><small>프로필·비밀번호 · 서버의 내 계정에 적용</small></button>
     ${isFloating ? '' : '<button type="button" class="secondary" id="open-integrations" disabled hidden><strong>통합 관리</strong><small>웹훅·슬래시 명령어·봇 계정</small></button>'}
     <button type="button" class="secondary" id="open-server-management" disabled hidden><strong>서버 전체 관리</strong><small>사용자·역할·채널·저장소·SMTP</small></button>
     <p id="console-access-description">관리자 권한을 확인하는 중…</p>
   </section>
   <h3 class="device-settings-title">이 기기의 앱 설정</h3>`);
 $('#open-account-tokens',dialog).onclick=()=>{dialog.close();openAccount({tokens:true});};
 $('#open-account-settings',dialog).onclick=()=>{dialog.close();openAccount();};
 const integrationButton = $('#open-integrations',dialog);
 if (integrationButton) api.integrationAccess().then(access => {
   if (!integrationButton.isConnected || !dialog.open || epoch !== state.generation || !integrations.availableKinds(access).length) return;
   integrationButton.disabled = integrationButton.hidden = false;
   integrationButton.onclick = () => { dialog.close(); integrations.open(access); };
 }).catch(() => { /* Keep the shortcut hidden until the server confirms access. */ });
 $('#open-server-management',dialog).onclick=()=>{dialog.close();openManagement();};
 api.getConsoleAccess().then(access=>{if(epoch!==state.generation||!dialog.open||!$('#open-server-management'))return;$('#open-server-management').hidden=!access.available;$('#open-server-management').disabled=!access.available;$('#console-access-description').textContent=access.available?'서버 전체 관리는 현재 시스템 관리자 계정으로 사용할 수 있습니다.':'서버 전체 관리는 시스템 관리자 역할이 있는 계정만 사용할 수 있습니다.';}).catch(error=>{if(epoch===state.generation&&$('#console-access-description'))$('#console-access-description').textContent=clean(error);});
 }
 async function openManagement(){const current=++ticket,epoch=state.generation,dialog=$('#server-management-dialog');dialog.innerHTML='<div class="dialog-head"><h2 id="server-management-title">서버 전체 관리</h2><button type="button" class="icon-btn" id="server-management-close" aria-label="서버 관리 닫기">×</button></div><p class="scope-note">기존 Mattermost 관리 기능을 앱 안에서 사용합니다. 저장한 변경은 서버 전체에 적용됩니다. 서버 버전·라이선스·권한 제한이 그대로 적용됩니다.</p><p id="management-access-status" class="account-status" role="status">시스템 관리자 권한 확인 중…</p><div id="server-management-links"></div>';$('#server-management-close').onclick=()=>dialog.close();dialog.onclose=()=>{ticket++;nativeAdmin.reset();};dialog.showModal();
 try{const access=await api.getConsoleAccess();if(current!==ticket||epoch!==state.generation||!dialog.open)return;if(!access.available){$('#management-access-status').textContent='현재 계정에 시스템 관리자 권한이 없습니다.';return;}$('#management-access-status').textContent='System Admin · 서버에 저장';const cards=list=>list.map(([key,name,description])=>`<button type="button" data-console-section="${key}"><strong>${name}</strong><small>${description}</small></button>`).join('');
 const links=$('#server-management-links');
 links.innerHTML='<div class="server-management-grid">'+cards(sections.slice(0,4))+'<button type="button" id="open-plugin-settings"><strong>플러그인 설정</strong><small>Mattermost 공식 콘솔에서 설치된 플러그인 설정</small></button></div><details class="management-more"><summary>팀·권한·로그 등 추가 서버 관리</summary><div class="server-management-grid">'+cards(sections.slice(4))+'</div></details><p class="scope-note">파일 저장소의 로컬 디렉터리는 서버의 경로입니다. 이 PC의 다운로드 폴더 설정이 아닙니다. 저장소 변경 시 기존 파일 이전과 서버 재시작이 필요한지는 서버 안내를 확인하세요.</p>';
 for(const button of links.querySelectorAll('[data-console-section]'))button.onclick=async()=>{button.disabled=true;try{await nativeAdmin.show(button.dataset.consoleSection);}catch(error){$('#management-access-status').textContent=clean(error);}finally{button.disabled=false;}};
 const plugins=$('#open-plugin-settings',links);
 plugins.onclick=async()=>{plugins.disabled=true;try{await api.openSystemConsole('plugins');}catch(error){if(current===ticket&&dialog.open)$('#management-access-status').textContent=clean(error);}finally{plugins.disabled=false;}};
 }catch(error){if(current===ticket&&$('#management-access-status'))$('#management-access-status').textContent=clean(error);}
 }
 async function openAccount({tokens=false}={}){const current=++ticket,epoch=state.generation,dialog=$('#account-settings-dialog');dialog.innerHTML='<div class="dialog-head"><h2 id="account-settings-title">내 계정 설정</h2><button class="icon-btn" id="account-settings-close" aria-label="계정 설정 닫기">×</button></div><div id="account-settings-content"><p>불러오는 중…</p></div>';$('#account-settings-close').onclick=()=>dialog.close();dialog.onclose=()=>{ticket++;dialog.querySelectorAll('input[type=password]').forEach(input=>input.value='');};dialog.showModal();
 try{const user=await api.accountProfile();if(current!==ticket||epoch!==state.generation||!dialog.open)return;$('#account-settings-content').innerHTML=`<p class="scope-note">내 계정의 서버 설정입니다. 역할·다른 사용자의 정보·서버 전체 설정은 변경할 수 없습니다.</p><p class="account-identity">@${esc(user.username)}</p><form id="account-profile-form">${[['nickname','닉네임'],['first_name','이름'],['last_name','성'],['position','직책'],['email','이메일']].map(([key,label])=>`<label class="account-field"><span>${label}</span><input name="${key}" value="${esc(user[key]||'')}" ${key==='email'?'type="email" required maxlength="254"':'maxlength="'+(key==='position'?128:64)+'"'}></label>`).join('')}<p id="account-profile-status" class="account-status" role="status"></p><button class="primary" type="submit">프로필 저장</button></form><section class="account-password-section"><h3>비밀번호 변경</h3>${user.auth_service?'<p>외부 인증 계정입니다. 비밀번호는 해당 인증 서비스에서 변경하세요.</p>':'<form id="account-password-form"><label class="account-field"><span>현재 비밀번호</span><input name="current" type="password" autocomplete="current-password" required maxlength="1024"></label><label class="account-field"><span>새 비밀번호</span><input name="next" type="password" autocomplete="new-password" required maxlength="1024"></label><label class="account-field"><span>새 비밀번호 확인</span><input name="confirm" type="password" autocomplete="new-password" required maxlength="1024"></label><p class="scope-note">서버의 비밀번호 정책이 적용됩니다. 비밀번호는 앱에 저장하지 않습니다.</p><p id="account-password-status" class="account-status" role="status"></p><button class="secondary" type="submit">비밀번호 변경</button></form>'}</section>`;
 const content=$('#account-settings-content');
 profileControls.mount(content,user);
 accountTokens.mount(content,user,{expanded:tokens});
 $('#account-profile-form').onsubmit=async event=>{event.preventDefault();const form=event.currentTarget,button=form.querySelector('button');button.disabled=true;try{await api.saveAccountProfile(Object.fromEntries(new FormData(form)));if(current===ticket&&epoch===state.generation)$('#account-profile-status').textContent='프로필을 서버에 저장했습니다.';}catch(error){if(current===ticket&&$('#account-profile-status'))$('#account-profile-status').textContent=clean(error);}finally{button.disabled=false;}};
 if($('#account-password-form'))$('#account-password-form').onsubmit=async event=>{event.preventDefault();const form=event.currentTarget,button=form.querySelector('button');if(form.elements.next.value!==form.elements.confirm.value){$('#account-password-status').textContent='새 비밀번호 확인이 일치하지 않습니다.';return;}button.disabled=true;try{await api.changeAccountPassword(form.elements.current.value,form.elements.next.value);if(current===ticket&&epoch===state.generation){form.reset();$('#account-password-status').textContent='서버의 비밀번호를 변경했습니다.';}}catch(error){if(current===ticket&&$('#account-password-status'))$('#account-password-status').textContent=clean(error);}finally{button.disabled=false;}};
 }catch(error){if(current===ticket&&epoch===state.generation&&$('#account-settings-content'))$('#account-settings-content').textContent=clean(error);}
 }
 window.messenger?.onAccountProfile(user=>{if(state.me?.id===user.id)userStatus.receive(user);});
 function reset(){ticket++;nativeAdmin.reset();$('#server-management-dialog').close();$('#server-management-dialog').innerHTML='';$('#account-settings-dialog').close();$('#account-settings-dialog').innerHTML='';$('#status-emoji-dialog').close();}
 return {mount,openAccount,reset};
})();
