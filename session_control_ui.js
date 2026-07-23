/* Non-invasive session controls. Ordinary stage progression remains owned by the original tutor. */
(function(){
  const css=document.createElement('style');
  css.textContent=`
  #teacher-intervention-btn{background:#6d28d9!important;color:#fff!important}
  .sc-mask{display:none;position:fixed;inset:0;z-index:15000;background:rgba(2,6,23,.78);align-items:center;justify-content:center;padding:24px}
  .sc-card{width:min(680px,94vw);background:#0f172a;border:1px solid #475569;border-radius:16px;padding:20px;color:#e2e8f0;max-height:90vh;overflow:auto}
  .sc-card textarea{width:100%;min-height:120px}.sc-row{display:flex;gap:12px;align-items:center;flex-wrap:wrap}.sc-actions{display:flex;gap:10px;justify-content:flex-end;margin-top:14px;flex-wrap:wrap}
  #final-evaluation-panel{display:none;margin:10px 12px;padding:14px;border:1px solid #334155;border-radius:12px;background:#020617;color:#cbd5e1;font-size:13px;line-height:1.7}
  #route-version-badge{font-size:12px;color:#c4b5fd;margin-left:8px}`;
  document.head.appendChild(css);

  const sid=()=>{try{return SESSION_ID}catch{return window.SESSION_ID||'default'}};
  const base=()=>{try{return API_BASE}catch{return window.API_BASE||window.location.origin}};
  const esc=(v)=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
  const route=()=>{try{return Array.isArray(inquiryRoadmap)?inquiryRoadmap:[]}catch{return Array.isArray(window.inquiryRoadmap)?window.inquiryRoadmap:[]}};
  const index=()=>{try{return Number(currentStageIndex)||0}catch{return Number(window.currentStageIndex)||0}};

  function setRoute(next,version){
    if(!Array.isArray(next)||!next.length)return;
    try{inquiryRoadmap=next}catch{}
    window.inquiryRoadmap=next;
    localStorage.setItem('inquiryRoadmap',JSON.stringify(next));
    localStorage.setItem('inquiryRoadmap_current',JSON.stringify(next));
    if(version)localStorage.setItem('sessionRouteVersion',String(version));
    try{renderRoadmap()}catch{}
    try{renderDiagram()}catch{}
  }

  function renderEvaluation(ev,reportReady=false){
    if(!ev||!reportReady)return;
    let panel=document.getElementById('final-evaluation-panel');
    if(!panel){
      panel=document.createElement('div');panel.id='final-evaluation-panel';
      const side=document.querySelector('.side');const row=document.querySelector('.input-row');
      if(side&&row)side.insertBefore(panel,row);else document.body.appendChild(panel);
    }
    const dimensions=Object.values(ev.dimensions||{});
    const feedback=String(ev.studentFacingFeedback||'').trim();
    panel.style.display='block';
    panel.innerHTML=`<b>本次实验评价</b>${feedback?`<div style="margin-top:8px;color:#e2e8f0">${esc(feedback)}</div>`:''}<div style="margin-top:8px">${dimensions.map(x=>`<div><strong>${esc(x.label||'评价')}</strong>：${esc(x.summary||'')}</div>`).join('')}</div><button id="view-report-details-btn" class="secondary" style="margin-top:10px">查看报告详情</button>`;
    const button=document.getElementById('view-report-details-btn');
    if(button)button.onclick=()=>{const report=document.getElementById('experiment-report-panel');if(report)report.scrollIntoView({behavior:'smooth',block:'start'});};
  }

  function install(){
    const top=document.querySelector('.top-actions');
    if(top&&!document.getElementById('teacher-intervention-btn')){
      const badge=document.createElement('span');badge.id='route-version-badge';badge.textContent=`路线 v${localStorage.getItem('sessionRouteVersion')||1}`;
      const btn=document.createElement('button');btn.id='teacher-intervention-btn';btn.textContent='教师介入';btn.onclick=()=>document.getElementById('session-control-modal').style.display='flex';
      top.appendChild(badge);top.appendChild(btn);
    }
    if(document.getElementById('session-control-modal'))return;
    const mask=document.createElement('div');mask.id='session-control-modal';mask.className='sc-mask';
    mask.innerHTML=`<div class="sc-card"><h2>教师临时介入</h2><p>普通情况下不改变原阶段推进。只有教师明确勾选“本轮停留当前阶段”时，才会暂停一次推进。</p>
      <label>教师说明</label><textarea id="sc-instruction" placeholder="例如：下一轮先让学生比较两项证据，不要直接给结论。"></textarea>
      <div class="sc-row"><label><input id="sc-hold" type="checkbox"> 本轮停留当前阶段</label><label>持续轮数 <input id="sc-turns" type="number" min="1" max="20" value="1" style="width:70px"></label></div>
      <div class="sc-actions"><button id="sc-insert" class="secondary">把说明插入为下一补充阶段</button><button id="sc-clear" class="secondary">结束介入</button><button id="sc-close" class="secondary">关闭</button><button id="sc-start" class="primary">应用下一轮</button></div><div id="sc-status"></div></div>`;
    document.body.appendChild(mask);
    document.getElementById('sc-close').onclick=()=>mask.style.display='none';
    document.getElementById('sc-start').onclick=async()=>{
      const instruction=document.getElementById('sc-instruction').value.trim();if(!instruction)return;
      const r=await fetch(`${base()}/api/sessions/${encodeURIComponent(sid())}/interventions`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({instruction,scope:'turn_count',remainingTurns:Number(document.getElementById('sc-turns').value)||1,holdStage:document.getElementById('sc-hold').checked})});
      const d=await r.json();document.getElementById('sc-status').textContent=d.ok?'教师介入已应用。':(d.error||'应用失败');
    };
    document.getElementById('sc-clear').onclick=async()=>{await fetch(`${base()}/api/sessions/${encodeURIComponent(sid())}/interventions/current`,{method:'DELETE'});document.getElementById('sc-status').textContent='教师介入已结束。'};
    document.getElementById('sc-insert').onclick=async()=>{
      const instruction=document.getElementById('sc-instruction').value.trim();if(!instruction)return;
      const stage={id:`teacher_support_${Date.now()}`,stageName:'教师补充支架',title:'教师补充支架',dialogueMove:'recover_confusion',inquiryTask:instruction,experimentTask:instruction,studentAction:instruction,tutorAction:'根据教师说明提供一个最小支架，不直接给答案。',advanceCondition:'学生完成该补充说明要求后继续原路线。',completionEvidence:['学生完成教师补充要求'],allowedSceneUpdates:[],requiredMaterials:[]};
      const r=await fetch(`${base()}/api/sessions/${encodeURIComponent(sid())}/route-revisions`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({type:'insert_after_current',currentStageIndex:index(),stage,reason:instruction,source:'teacher'})});
      const d=await r.json();if(d.ok){setRoute(d.routeState.activeRoadmap,d.routeState.routeVersion);document.getElementById('route-version-badge').textContent=`路线 v${d.routeState.routeVersion}`;document.getElementById('sc-status').textContent='补充阶段已插入当前阶段之后。';}else document.getElementById('sc-status').textContent=d.error||'路线调整失败';
    };
  }

  const previous=typeof applyBackendUpdate==='function'?applyBackendUpdate:null;
  const wrapped=function(data){
    if(previous)previous(data);
    if(Array.isArray(data?.roadmap)&&data.roadmap.length)setRoute(data.roadmap,data.routeVersion);
    if(data?.routeVersion){const b=document.getElementById('route-version-badge');if(b)b.textContent=`路线 v${data.routeVersion}`;}
    if(data?.finalEvaluation)renderEvaluation(data.finalEvaluation,Boolean(data?.reportState?.ready||data?.finalReportReady||data?.exportReady||data?.sessionStatus==='completed'));
  };
  try{applyBackendUpdate=wrapped}catch{}window.applyBackendUpdate=wrapped;
  document.addEventListener('DOMContentLoaded',install);
})();
