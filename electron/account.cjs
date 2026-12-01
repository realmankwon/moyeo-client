const {validId}=require('./client.cjs');
const {randomUUID}=require('node:crypto');
const editable={nickname:64,first_name:64,last_name:64,position:128,email:254};
const tokenPageSize = 50;
const maxTokenLifetimeDays = 36500;
const dayMs = 86400000;
class AccountService {
 constructor(client){this.client=client;this.picture=null;}
 async current(){if(!this.client.me)throw Error('먼저 로그인해 주세요.');const epoch=this.client.mediaKey,id=this.client.me.id,user=(await this.client.request('/users/me')).data;this.assert(epoch,id);if(user.id!==id)throw Error('현재 계정을 확인할 수 없습니다.');return {user,epoch,id};}
 assert(epoch,id){if(epoch!==this.client.mediaKey||id!==this.client.me?.id)throw Error('계정이 변경되었습니다. 다시 시도해 주세요.');}
 public(user){const value={};for(const key of ['id','username','nickname','first_name','last_name','position','email','locale','auth_service','update_at','last_picture_update'])value[key]=user[key]??'';value.props={};try{const status=typeof user.props?.customStatus==='string'?JSON.parse(user.props.customStatus):user.props?.customStatus;if(status&&typeof status==='object'&&!Array.isArray(status))value.props.customStatus=JSON.stringify(Object.fromEntries(['emoji','text','duration','expires_at'].filter(key=>typeof status[key]==='string').map(key=>[key,status[key]])));}catch{}return this.client.withAvatar(value);}
 async profile(){const {user}=await this.current();return this.public(user);}
 async accessTokenPolicy() {
  const { epoch, id } = await this.current();
  const { data } = await this.client.request('/config/client?format=old');
  this.assert(epoch, id);
  const limit = data?.MaximumPersonalAccessTokenLifetimeDays;
  const days = limit === '' || limit == null ? NaN : Number(limit);
  return {
   disabled: data?.EnableUserAccessTokens === false || data?.EnableUserAccessTokens === 'false',
   maxDays: Number.isInteger(days) && days >= 0 && days <= maxTokenLifetimeDays ? days : null,
  };
 }
 async tokenRequest(path, options) {
  try { return (await this.client.request(path, options)).data; }
  catch (error) {
   if (error.status === 403 || error.status === 501) throw Error('이 작업이 서버에서 허용되지 않습니다. 관리자에게 개인 액세스 토큰 설정과 계정 권한을 확인해 주세요.');
   if (error.status === 401) throw Error('개인 액세스 토큰을 관리하려면 다시 로그인해 주세요.');
   if (error.status === 404) throw Error('토큰이 이미 폐기되었거나 이 서버에서 토큰 관리 기능을 사용할 수 없습니다.');
   if (error.status === 400) throw Error('서버가 토큰 요청을 거부했습니다. 설명과 만료 기간 또는 토큰 상태를 확인해 주세요.');
   if (error.status) throw Error(`개인 액세스 토큰 요청에 실패했습니다 (${error.status}).`);
   throw error;
  }
 }
 async listAccessTokens(page = 0) {
  if (!Number.isInteger(page) || page < 0 || page > 10000) throw Error('토큰 목록 페이지를 확인해 주세요.');
  const { epoch, id } = await this.current();
  const data = await this.tokenRequest(`/users/${validId(id)}/tokens?page=${page}&per_page=${tokenPageSize}`) ?? [];
  this.assert(epoch, id);
  if (!Array.isArray(data)) throw Error('서버에서 토큰 목록을 읽을 수 없습니다.');
  const tokens = data.filter(item => item?.user_id === id).map(item => ({
   id: validId(item.id),
   description: typeof item.description === 'string' ? item.description : '',
   active: item.is_active === true,
   expiresAt: Number.isSafeInteger(item.expires_at) && item.expires_at > 0 && item.expires_at <= 8.64e15 ? item.expires_at : 0,
  }));
  return { tokens, more: data.length === tokenPageSize };
 }
 async createAccessToken(description, expiresInDays) {
  if (typeof description !== 'string' || !description.trim() || Buffer.byteLength(description.trim(), 'utf8') > 255) {
   throw Error('토큰 설명을 입력해 주세요. 설명은 UTF-8 기준 255바이트 이하여야 합니다.');
  }
  if (expiresInDays != null && (!Number.isInteger(expiresInDays) || expiresInDays < 1 || expiresInDays > maxTokenLifetimeDays)) {
   throw Error('만료 기간을 일 단위로 입력해 주세요.');
  }
  const { epoch, id } = await this.current();
  const body = { description: description.trim() };
  if (expiresInDays != null) body.expires_at = Date.now() + expiresInDays * dayMs;
  const result = await this.tokenRequest(`/users/${validId(id)}/tokens`, { method: 'POST', body });
  this.assert(epoch, id);
  if (result?.user_id !== id || typeof result.token !== 'string' || !result.token || result.token.length > 1024) {
   throw Error('발급된 토큰 값을 확인할 수 없습니다. 목록을 확인해 주세요.');
  }
  return result.token;
 }
 async changeAccessToken(tokenId, action) {
  if (typeof tokenId !== 'string' || !['enable', 'disable', 'revoke'].includes(action)) throw Error('토큰과 변경 작업을 확인해 주세요.');
  validId(tokenId);
  const { epoch, id } = await this.current();
  const token = await this.tokenRequest(`/users/tokens/${tokenId}`);
  this.assert(epoch, id);
  if (token?.id !== tokenId || token.user_id !== id) throw Error('이 화면에서는 내 계정의 토큰만 관리할 수 있습니다.');
  await this.tokenRequest(`/users/tokens/${action}`, { method: 'POST', body: { token_id: tokenId } });
  this.assert(epoch, id);
 }
 async save(values){if(!values||typeof values!=='object'||Array.isArray(values)||Object.keys(values).some(key=>!Object.hasOwn(editable,key)))throw Error('수정할 프로필 항목을 확인해 주세요.');const patch={};for(const [key,value]of Object.entries(values)){if(typeof value!=='string'||value.length>editable[key])throw Error('프로필 입력 길이를 확인해 주세요.');patch[key]=value.trim();}if(patch.email!==undefined&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(patch.email))throw Error('이메일 주소를 확인해 주세요.');const {epoch,id}=await this.current();validId(id);const result=(await this.client.request('/users/'+id+'/patch',{method:'PUT',body:patch})).data;this.assert(epoch,id);if(result.id!==id)throw Error('프로필 저장 결과를 확인할 수 없습니다.');this.client.me={...this.client.me,...result};return this.public(this.client.me);}
 async refreshed(epoch,id){const {user}=await this.current();this.assert(epoch,id);this.client.me={...this.client.me,...user};return this.public(this.client.me);}
 stagePicture(bytes,epoch,id){this.assert(epoch,id);if(!Buffer.isBuffer(bytes)||bytes.length>10*1024*1024||!bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')))throw Error('프로필 사진 데이터를 확인해 주세요.');const key=randomUUID();this.picture={key,bytes,epoch,id};return {key,preview:'data:image/png;base64,'+bytes.toString('base64')};}
 async savePicture(key){const {epoch,id}=await this.current(),picture=this.picture;if(!picture||picture.key!==key||picture.epoch!==epoch||picture.id!==id)throw Error('프로필 사진을 다시 선택해 주세요.');const form=new FormData();form.set('image',new Blob([picture.bytes],{type:'image/png'}),'profile.png');await this.client.multipart('/users/'+validId(id)+'/image',form);this.assert(epoch,id);if(this.picture===picture)this.picture=null;return this.refreshed(epoch,id);}
 async resetPicture(){const {epoch,id}=await this.current();await this.client.request('/users/'+validId(id)+'/image',{method:'DELETE'});this.assert(epoch,id);this.picture=null;return this.refreshed(epoch,id);}
 async customStatus(values){
  if(!values||typeof values!=='object'||Array.isArray(values)||Object.keys(values).some(key=>!['emoji','text','duration','expires_at'].includes(key)))throw Error('상태 설정 항목을 확인해 주세요.');
  const {emoji='',text='',duration='',expires_at=''}=values;
  if(typeof emoji!=='string'||!/^:?[a-zA-Z0-9_+-]{0,64}:?$/.test(emoji)||typeof text!=='string'||[...text].length>100||typeof duration!=='string'||!['','thirty_minutes','one_hour','four_hours','today','this_week','date_and_time'].includes(duration))throw Error('상태 이모지와 메시지(100자 이하)를 확인해 주세요.');
  const body={emoji:emoji.replace(/^:|:$/g,'')||(text.trim()?'speech_balloon':''),text:text.trim(),duration};if(!body.emoji&&!body.text)throw Error('상태 메시지나 이모지를 선택해 주세요.');
  if(duration){const time=typeof expires_at==='string'?Date.parse(expires_at):NaN;if(!Number.isFinite(time)||time<=Date.now())throw Error('상태를 해제할 미래 시간을 선택해 주세요.');body.expires_at=new Date(time).toISOString();}else if(expires_at)throw Error('자동 해제 시간을 확인해 주세요.');
  const {epoch,id}=await this.current();await this.client.request('/users/'+validId(id)+'/status/custom',{method:'PUT',body});this.assert(epoch,id);return this.refreshed(epoch,id);
 }
 async clearCustomStatus(){const {epoch,id}=await this.current();await this.client.request('/users/'+validId(id)+'/status/custom',{method:'DELETE'});this.assert(epoch,id);return this.refreshed(epoch,id);}
 async password(currentPassword,newPassword){if(typeof currentPassword!=='string'||!currentPassword||currentPassword.length>1024||typeof newPassword!=='string'||!newPassword||newPassword.length>1024)throw Error('현재 비밀번호와 새 비밀번호를 확인해 주세요.');const {user,epoch,id}=await this.current();if(user.auth_service)throw Error('외부 인증 계정의 비밀번호는 해당 인증 서비스에서 변경해 주세요.');await this.client.request('/users/'+validId(id)+'/password',{method:'PUT',body:{current_password:currentPassword,new_password:newPassword}});this.assert(epoch,id);return true;}
}
module.exports={AccountService};
