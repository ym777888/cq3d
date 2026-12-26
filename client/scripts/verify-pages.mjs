import {createServer} from 'vite';
import {createSSRApp} from 'vue';
import {createRouter,createMemoryHistory} from 'vue-router';
import {renderToString} from '@vue/server-renderer';
import {fileURLToPath} from 'node:url';
import {resolve,dirname} from 'node:path';

const client=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const storage=new Map();
globalThis.localStorage={getItem:key=>storage.get(key)||null,setItem:(key,value)=>storage.set(key,value)};
/** 无浏览器渲染所有菜单页面，捕获模板、数据及路由绑定中的运行时错误。 */
async function verify(){
 const server=await createServer({root:client,server:{middlewareMode:true,hmr:false,ws:false},appType:'custom',logLevel:'error'});
 try{
  const {default:App}=await server.ssrLoadModule('/src/App.vue');
  const {games,playsFor,profilePages,gamePath,profilePath}=await server.ssrLoadModule('/src/catalog.ts');
  // 无浏览器验证没有会员接口，显式启用目录内彩种以覆盖真实的游戏导航和铃铛。
  const { store } = await server.ssrLoadModule('/src/store.ts');
  store.games=games.map(g=>({title:g.name,enabled:1}));
  const pages=games.flatMap(g=>playsFor(g.name).filter(p=>p.id!=='chat').map(p=>({path:gamePath(g.name,p.name)+"?view=board",text:p.name==='直选'?'三字定位':p.name})));
  pages.push(...profilePages.map(p=>({path:profilePath(p.name),text:p.name})),...[
   ['/login','会员登录'],['/register','代理邀请码'],['/recover','一次性恢复码'],['/agent/login','登录代理'],['/agent','收入概览'],['/orders','未结主单'],['/orders?view=detail','未结详单'],['/settled','已结主单'],['/settled?view=detail','已结详单'],['/reports','报表查询'],['/reports/2026-10-27','按游戏汇总'],['/results','开奖结果'],['/rules','游戏规则'],['/announcements','系统公告'],['/game/ca3d/quick?tab=操作说明','快译使用说明'],['/game/ca3d/quick?tab=停押注单','任务号'],['/game/ca3d/group3?sub=组三胆拖','胆码'],
  ].map(([path,text])=>({path,text})));
  for(const g of games)for(const suffix of ["","?layout=mobile"]){
    pages.push({path:gamePath(g.name)+suffix,text:'aria-label="打开聊天下注"',room:true});
  }
  const mobileTitles = {
    '/profile/avatar':'设置头像',
    '/orders':'投注记录', '/settled':'投注记录', '/results':'开奖结果',
    '/profile/info':'基本资料', '/profile/password':'修改密码', '/profile/ledger':'交易流水',
    '/announcements':'系统公告', '/rules':'游戏规则',
  };
  const mobilePages=pages.filter(p=>!p.room&&!['/login','/agreement','/recover','/register','/agent/login','/agent'].includes(p.path)).map(p=>({
    path:p.path+(p.path.includes('?')?'&':'?')+'layout=mobile',
    text:p.path.startsWith('/game/') ? '关闭开奖提示音' : mobileTitles[p.path.split('?')[0]] ?? '打开手机菜单',
  }));
  pages.push({path:'/profile/avatar',text:'选择头像'},{path:'/profile/avatar?layout=mobile',text:'设置头像'},{path:'/game/pc28/main',text:'系统播报与下注动态'},{path:'/game/pc28/main?layout=mobile',text:'系统播报与下注动态'},{path:'/home',text:'个人中心'},{path:'/mobile/profile',text:'基本资料'},{path:'/mobile/service',text:'在线客服暂未开放'},...mobilePages);
  for(const [path,name] of [['deposit','充值'],['withdraw','提现']]){
   pages.push({path:'/mobile/'+path,text:name+'金额'},{path:'/mobile/'+path+'?view=records',text:name+'记录'});
  }
  pages.push({path:'/results?game=加拿大PC28',text:'输入期号'},{path:'/results?layout=mobile&game=福彩3D',text:'开奖记录'});
  for(const [range,label] of Object.entries({today:'今天',yesterday:'昨天',week:'本周',month:'本月',lastMonth:'上月'})) pages.push({path:'/PersonalReport?range='+range,text:label});
  pages.push({path:'/mobile/service',text:'在线客服',serviceUrl:'https://support.example.org/chat'});
  for(const page of pages){
   store.branding.serviceUrl=page.serviceUrl||'';
   const router=createRouter({history:createMemoryHistory(),routes:[{path:'/game/:gameId/:playId',component:{render:()=>null}},{path:'/profile/:tab',component:{render:()=>null}},{path:'/reports/:date?',component:{render:()=>null}},{path:'/:pathMatch(.*)*',component:{render:()=>null}}]});
   await router.push(page.path);await router.isReady();
   const app=createSSRApp(App);app.use(router);
   const recent=page.path==='/results?layout=mobile&game=福彩3D';
   if(recent)store.draws=Array.from({length:51},(_,i)=>({game:'福彩3D',period:String(999-i),digits:'012',time:'2026/12/22 00:00:00'}));
   const rulesPage=['/rules','/rules?layout=mobile'].includes(page.path);
   const overview=['/results','/results?layout=mobile'].includes(page.path);
   const ordersPage=/^\/(orders|settled)(\?|$)/.test(page.path);
   if(rulesPage || overview || ordersPage)store.games[0].enabled=0;
   const html=await renderToString(app);
   if(page.room && (!html.includes('class="room-rules"') || html.indexOf('class="room-rules"')>html.indexOf('</header>') || !/class="bet"[^>]*>\s*下注/.test(html)))throw Error(page.path+' 缺少顶部规则或底部下注入口');
   if(page.room){
    if(/点击版|mb-click-tab/.test(html))throw Error(page.path+' 聊天窗不应有点击版入口');
    const header=html.split('</header>')[0];
    if(header.indexOf('class="room-rules"')<header.indexOf('开奖提示音'))throw Error(page.path+' 规则应位于铃铛右侧');
    if(page.path.includes('layout=mobile') && (!/<dialog[^>]*class="mb-game-dialog"/.test(html) || !html.includes('aria-current="true"') || header.indexOf('mb-game-title')>header.indexOf('mb-line')))throw Error(page.path+' 彩种弹窗或当前彩种状态异常');
   }
   if(page.room && !html.includes('aria-label="聊天下注"'))throw Error(page.path+' 缺少聊天下注输入框');
   if(rulesPage || overview || ordersPage)store.games[0].enabled=1;
   if(ordersPage){
    if(/order-statistics|aria-label="选择游戏"/.test(html) || !html.includes('单号、内容、标签'))throw Error(page.path+' 投注记录应保留查询栏并移除彩种选择');
   }
   if(page.path.startsWith('/mobile/deposit') || page.path.startsWith('/mobile/withdraw')){
    const header=html.split('</header>')[0];
    const label=page.path.startsWith('/mobile/deposit')?'充值记录':'提现记录';
    if(header.includes('打开手机菜单') || header.includes('aria-label="'+label+'"')===page.path.includes('view=records'))throw new Error(page.path+' 充提记录入口异常');
   }
   if(rulesPage){
    const rules=html.split('class="game-rules')[1]?.split('</section>')[0] || '';
    if(!rules.includes('aria-label="选择游戏"') || rules.includes('基本说明') || rules.includes(games[0].name) || (rules.match(/<option/g)||[]).length!==games.length-1 || !rules.includes('selected') || /<nav|<button/.test(rules) || (page.path.includes('mobile') && rules.includes('reference-page-title')))throw new Error('游戏规则应仅显示启用的彩种和规则正文');
   }
   if(page.path==='/mobile/service'){
    const header=html.split('</header>')[0];
    if(!header.includes('aria-label="返回"') || (header.match(/<button/g)||[]).length!==1 || html.includes('aria-label="底部导航"') || html.includes('mb-with-tabs'))throw new Error('客服页只保留标题和返回按钮');
    const content=html.split('class="mb-service">')[1]?.split('</main>')[0] || '';
    if(page.serviceUrl ? (!content.includes('<iframe') || !content.includes('src="'+page.serviceUrl+'"') || content.includes('target="_blank"')) : content.includes('<iframe'))throw new Error('客服页面嵌入状态错误');
   }
   if(page.text==='投注记录' && (!html.split('</header>')[0].includes('>投注记录</h1>') || !html.includes('未结明细') || !html.includes('今日已结')))throw new Error('投注记录标题或页签缺失');
   if(page.path.includes('layout=mobile') && Object.hasOwn(mobileTitles,page.path.split('?')[0])){
    const header=html.split('</header>')[0];
    if(!header.includes('>'+page.text+'</h1>'))throw new Error(page.path+' 标题不正确');
    if(page.path.startsWith('/profile/ledger') && (html.includes('mb-user-strip') || html.includes('mb-personal-tabs') || !html.includes('账变明细')))throw new Error('交易流水应保留流水表并隐藏账户栏和资料页签');
    if(/^\/profile\/(info|password)\?/.test(page.path) && (html.includes('mb-user-strip') || html.includes('mb-personal-tabs') || !header.includes('>'+page.text+'</h1>')))throw new Error('资料页应显示独立标题并隐藏账户栏和切换页签');
    if(page.path.startsWith('/profile/ledger') && !header.includes('>交易流水</h1>'))throw new Error('交易流水标题不正确');
    if(!header.includes('aria-label="返回"') || (header.match(/<button/g)||[]).length!==1)throw new Error(page.path+' 标题栏应仅保留返回按钮');
   }
   if(recent){
    store.draws=[];
    if((html.match(/class="recent-row"/g)||[]).length!==50 || !html.includes('第999期') || html.includes('第949期') || html.includes('输入期号'))throw new Error('手机开奖记录应仅显示最近50期');
   }
   if(['/home','/mobile/profile','/results?layout=mobile'].includes(page.path)){
    const tabs=html.split('aria-label="底部导航"')[1]?.split('</nav>')[0] || '';
    if(!/购彩.*开奖.*奖励.*客服.*我的/s.test(tabs) || (tabs.match(/aria-current="page"/g)||[]).length!==1)throw new Error(page.path+' 底部导航缺失或选中项异常');
   }
   if(overview){
    const list=html.split('aria-label="各彩种最新开奖"')[1]?.split('</section>')[0] || '';
    if((list.match(/class="draw-row"/g)||[]).length!==games.length-1 || list.includes(games[0].name) || html.includes('输入期号'))throw new Error('开奖首页应仅显示已启用的彩种');
   }
   if(page.path.startsWith('/PersonalReport') && (!['个人报表','盈亏计算方式','充值','提现','投注','派彩','投注返水','赠送','抢/发红包','盈亏'].every(t=>html.includes(t)) || !html.split('</header>')[0].includes(page.text)))throw new Error('报表日期或统计项缺失');
   if(page.path==='/mobile/withdraw' && /<textarea[^>]*placeholder=/.test(html))throw new Error('提现备注框应无提示文字');
   if(page.path==='/mobile/withdraw' && (!html.includes('placeholder="输入金额"') || !html.includes('inputmode="numeric"') || !html.includes('pattern="[1-9][0-9]{0,12}"') || !html.includes('id="fund-remark"')))throw new Error('充提金额须为正整数并保留备注');
   if(page.path==='/mobile/deposit' && (!/充值通道.*充值金额.*id="fund-remark"/s.test(html) || html.includes('id="deposit"')))throw new Error('充值通道应在金额上方，未选中通道时禁止手输金额');
   if(page.path==='/mobile/deposit' && (!html.includes('等待支付') || !html.includes('role="timer"') || html.includes('确认提交')))throw new Error('充值应直接提交并提供支付倒计时弹窗');
   if(page.path==='/mobile/withdraw' && (html.includes('充值通道') || html.includes('等待支付')))throw new Error('提现页不应显示充值通道');
   if(page.path==='/home' && html.includes('打开手机菜单'))throw new Error('购彩首页不应再显示右上角菜单');
   if(page.path==='/mobile/profile'){
    const list=html.split('aria-label="更多功能"')[1]?.split('</nav>')[0] || '';
    const labels=['彩种排序','系统公告','线路检测','游戏规则'];
    const removed=['快捷金额','未结明细','今日已结','主页','个人中心','个人报表','两周报表','账变明细','开奖结果','安全退出'];
    if(removed.some(label=>list.includes(label)) || !labels.every(label=>list.includes(label)) || (list.match(/menu-arrow/g)||[]).length!==labels.length)throw new Error('我的页面菜单项或箭头缺失');
   }
   if(page.path==='/mobile/profile' && html.includes('额度转换'))throw new Error('仍有额度转换');
   if(page.path==='/mobile/profile' && !['设置头像','刷新余额','充值','提现','投注记录','历史报表','充值记录','提现记录','基本资料','修改密码','在线客服','交易流水','退出登录'].every(label=>html.includes(label)))throw new Error('我的页面缺少功能入口');
   if(page.path.startsWith('/game/') && html.includes('aria-label="底部导航"'))throw new Error('底部导航遮挡了游戏操作区');
   if(page.path.startsWith('/game/') && !/class="(?:mb-header|reference-header)"[^>]*>\s*(?:<!--.*?-->\s*)*<button[^>]+aria-label="返回并关闭游戏页面"/.test(html))throw new Error(page.path+' 顶部左侧缺少游戏返回箭头');
   if(page.path.startsWith('/game/') && page.path.includes('layout=mobile') && html.includes('打开手机菜单'))throw new Error(page.path+' 聊天版和点击版均应隐藏菜单');
   if(page.path.startsWith('/game/') && !html.includes('关闭开奖提示音'))throw new Error(page.path+' 缺少游戏铃铛');
   if(page.path.startsWith('/profile/avatar') && ((html.split('aria-label="选择头像"').at(-1).match(/aria-pressed=/g)||[]).length!==48 || !html.includes('当前头像') || !html.includes('保存')))throw new Error('设置头像页应显示全部头像、预览和保存按钮');
   if(page.path.startsWith('/profile/password') && (html.includes('恢复码') || (html.match(/class="reference-password"/g)||[]).length!==1 || html.includes('<h3>修改密码</h3>') || !html.includes('确认修改') || (html.match(/type="password"/g)||[]).length!==3))throw new Error('修改密码页面应只保留改密表单和页签标题');
   if(/模拟|演示|MOCK|简化 Mock/.test(html))throw new Error(page.path+" 残留提示");
   if(!html.includes(page.text))throw new Error(`${page.path} 未渲染预期内容：${page.text}`);
  }
  console.log(`页面渲染验证通过：${pages.length} 个地址（覆盖PC与手机点击版、55个原玩法及五球房间、${profilePages.length}个个人页及查询和子页签）。`);
 }finally{await server.close()}
}
verify().catch(error=>{console.error(error);process.exitCode=1});
