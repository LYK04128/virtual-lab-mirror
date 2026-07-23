

const STORAGE_KEY="ai_science_mirror_lab_config",ROADMAP_KEY="inquiryRoadmap",TEXT_KEY="inquiryRoadmapTeacherText",STAGE_KEY="currentStageIndex",API_BASE=(localStorage.getItem("API_BASE") || window.location.origin || "http://localhost:3000").replace(/\/$/,""),SESSION_ID=`mirror_${Date.now()}_${Math.random().toString(16).slice(2,8)}`;let dialogueHistory=[];let inquiryRoadmap=loadRoadmap();let currentStageIndex=Math.max(0,Math.min(Number(localStorage.getItem(STAGE_KEY)||"0")||0,inquiryRoadmap.length-1));localStorage.setItem(STAGE_KEY,String(currentStageIndex));let teacherRoadmapText=localStorage.getItem(TEXT_KEY)||roadmapToLocalText(inquiryRoadmap);let lab={mirrorX:0,tableY:0,objectX:0,objectY:0,objectDistance:240,dragging:false,dragOffsetX:0,dragOffsetY:0,wasDragging:false,showDistance:false,showRay:false,showProbeObject:false,showSymmetryLine:false,predictionMode:false,promptOverlay:""};
function defaultRoadmap(){return[{id:"stage_1",stageName:"第一阶段：观察与提出问题",dialogueMove:"phenomenon_elicitation",thinkingGoal:"引导学生观察镜中像的位置、可见性和不可触碰性，提出‘镜中的像到底在哪里’的问题。",inquiryTask:"学生先自由拖动物体，描述镜中像看起来在哪里、是否像真实物体一样存在，并说出自己的疑问。",starterPrompt:"你先观察一下镜子里的像，它看起来在哪里？",completionEvidence:["学生能描述镜中像的位置","学生意识到镜中像看得见但不能直接触碰"],allowedSceneUpdates:[]},{id:"stage_2",stageName:"第二阶段：预测与观察变化",dialogueMove:"prediction_prompt",thinkingGoal:"引导学生在继续操作前作出预测，并通过移动物体观察像是否同步变化。",inquiryTask:"学生预测物体向前、向后、上下移动时镜中像会怎样变化，再通过拖动物体观察预测是否成立。",starterPrompt:"如果你移动真实物体，镜子里的像会怎样变化？",completionEvidence:["学生能提出关于像如何变化的预测","学生观察到物体移动时像也随之变化"],allowedSceneUpdates:["predictionMode","promptOverlay"]},{id:"stage_3",stageName:"第三阶段：证据验证与规律建构",dialogueMove:"evidence_prompt",thinkingGoal:"引导学生用证据验证物体和像关于镜面对称、物距等于像距、像与物大小相等。",inquiryTask:"学生通过比较距离、观察对称辅助线或验证物体，说明物体和像之间的空间关系，并尝试总结规律。",starterPrompt:"你可以怎样证明物体和像到镜子的距离是否一样？",completionEvidence:["学生提出测量或比较物距和像距","学生能说出像和物体关于镜面对称"],allowedSceneUpdates:["showSymmetryLine","showDistance","showProbeObject"]},{id:"stage_4",stageName:"第四阶段：解释机制与迁移应用",dialogueMove:"mechanism_linking",thinkingGoal:"引导学生把观察到的规律与光的反射和人眼判断像的位置联系起来，并迁移到新情境。",inquiryTask:"学生解释为什么镜中像看得见但碰不到，为什么像看起来在镜后，并尝试判断换位置或换物体时规律是否仍成立。",starterPrompt:"为什么我们能看到镜中的像，却不能真正碰到它？",completionEvidence:["学生提到光从物体经镜面反射进入眼睛","学生能解释像为什么看起来在镜子后面"],allowedSceneUpdates:["showRay"]}]}
function normalizeRouteForLab(list){
  return (list || []).map((s,i)=>({
    id:s.id || `step_${i+1}`,
    title:s.title || s.stageName || `步骤 ${i+1}`,
    stageName:s.stageName || s.title || `步骤 ${i+1}`,
    pedagogicalMove:s.pedagogicalMove || s.mechanismReference || s.dialogueMove || "",
    mechanismReference:s.mechanismReference || s.pedagogicalMove || "",
    experimentTask:s.experimentTask || s.inquiryTask || "",
    inquiryTask:s.inquiryTask || s.experimentTask || "",
    tutorAction:s.tutorAction || s.starterPrompt || "",
    starterPrompt:s.starterPrompt || s.tutorAction || "",
    expectedStudentThinkingBehavior:s.expectedStudentThinkingBehavior || s.expectedThinkingBehavior || s.thinkingGoal || "",
    expectedThinkingBehavior:s.expectedThinkingBehavior || s.expectedStudentThinkingBehavior || s.thinkingGoal || "",
    thinkingGoal:s.thinkingGoal || s.expectedStudentThinkingBehavior || s.expectedThinkingBehavior || "",
    advanceCondition:s.advanceCondition || (Array.isArray(s.completionEvidence)?s.completionEvidence.join("；"):""),
    completionEvidence:Array.isArray(s.completionEvidence)?s.completionEvidence:(s.advanceCondition?[s.advanceCondition]:[]),
    targetThinkingSkills:Array.isArray(s.targetThinkingSkills)?s.targetThinkingSkills:[],
    allowedSceneUpdates:Array.isArray(s.allowedSceneUpdates)?s.allowedSceneUpdates:[],
    requiredMaterials:Array.isArray(s.requiredMaterials)?s.requiredMaterials:[],
    sourceTaskIds:Array.isArray(s.sourceTaskIds)?s.sourceTaskIds:[],
    conflictSource:s.conflictSource || "",
    dialogueMove:s.dialogueMove || s.pedagogicalMove || s.mechanismReference || ""
  }));
}
function loadRoadmap(){
  try{
    const raw=localStorage.getItem(ROADMAP_KEY);
    const parsed=raw?JSON.parse(raw):null;
    const route=Array.isArray(parsed)&&parsed.length?parsed:defaultRoadmap();
    return normalizeRouteForLab(route);
  }catch{
    return normalizeRouteForLab(defaultRoadmap());
  }
}
function supportName(k){return{predictionMode:"预测提示",promptOverlay:"屏幕提示语",showSymmetryLine:"对称辅助线",showDistance:"距离测量",measurementMode:"距离读数测量",showRuler:"距离读数测量工具",showProbeObject:"验证物体",showRay:"光路提示"}[k]||k}function roadmapToLocalText(list){return list.map((s)=>{const e=(s.completionEvidence||[]).map(x=>`- ${x}`).join("\n")||"- 暂无";const u=(s.allowedSceneUpdates||[]).map(supportName).join("、")||"无";return `${s.stageName}\n对话推进机制：${s.mechanismReference||""}\n探究任务：${s.inquiryTask||""}\n教学目标：${s.thinkingGoal}\n建议引导语：${s.starterPrompt}\n完成标志：\n${e}\n可用实验辅助：${u}`}).join("\n\n")}function persistRoadmap(){localStorage.setItem(ROADMAP_KEY,JSON.stringify(inquiryRoadmap));localStorage.setItem(TEXT_KEY,teacherRoadmapText||roadmapToLocalText(inquiryRoadmap));localStorage.setItem(STAGE_KEY,String(currentStageIndex))}function renderRoadmap(){const panel=document.getElementById("roadmap-panel");if(!panel)return;panel.innerHTML=`<div style="font-weight:800;color:#e0f2fe;margin-bottom:8px;">科学思维训练路线</div><div style="color:#94a3b8;margin-bottom:8px;">实验从第一阶段开始。只有学生完成当前任务并形成结论后，系统才会建议进入下一阶段。</div>`+inquiryRoadmap.map((s,i)=>{const cls=i<currentStageIndex?"roadmap-done":i===currentStageIndex?"roadmap-current":"roadmap-future";const mark=i<currentStageIndex?"✓":i===currentStageIndex?"→":"○";return `<div class="roadmap-item ${cls}">${mark} ${esc(s.stageName||("阶段"+(i+1)))}</div>`}).join("")}function renderDiagram(){const box=document.getElementById("diagram-view");if(!box)return;box.innerHTML=inquiryRoadmap.map((s,i)=>`<div class="flow-node"><b>${i+1}. ${esc(s.stageName)}</b><div class="small">${esc(s.inquiryTask||s.thinkingGoal||"")}</div><div style="color:#a7f3d0;font-size:12px;margin-top:6px;">实验辅助：${esc((s.allowedSceneUpdates||[]).map(supportName).join("、")||"无")}</div></div>${i<inquiryRoadmap.length-1?'<div class="flow-arrow">↓</div>':""}`).join("")}function openRoadmapModal(){document.getElementById("teacher-roadmap-text").value=teacherRoadmapText||roadmapToLocalText(inquiryRoadmap);document.getElementById("roadmap-modal").style.display="flex";renderDiagram()}function closeRoadmapModal(){document.getElementById("roadmap-modal").style.display="none"}async function refreshTextFromRoadmap(){try{const res=await fetch(`${API_BASE}/api/roadmap-to-text`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({roadmap:inquiryRoadmap})});const data=await res.json();teacherRoadmapText=data.teacherText||roadmapToLocalText(inquiryRoadmap)}catch{teacherRoadmapText=roadmapToLocalText(inquiryRoadmap)}document.getElementById("teacher-roadmap-text").value=teacherRoadmapText;persistRoadmap();renderDiagram()}async function saveTeacherText(){const status=document.getElementById("modal-status");teacherRoadmapText=document.getElementById("teacher-roadmap-text").value.trim();status.textContent="正在同步为系统参数...";try{const res=await fetch(`${API_BASE}/api/text-to-roadmap`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({teacherText:teacherRoadmapText,previousRoadmap:inquiryRoadmap})});const data=await res.json();if(!res.ok||!data.ok)throw new Error(data.error||"转换失败");inquiryRoadmap=data.roadmap||inquiryRoadmap;teacherRoadmapText=roadmapToLocalText(inquiryRoadmap);currentStageIndex=Math.min(currentStageIndex,inquiryRoadmap.length-1);persistRoadmap();renderRoadmap();renderDiagram();document.getElementById("teacher-roadmap-text").value=teacherRoadmapText;status.textContent="已保存，并同步到系统路线参数。"}catch(e){console.error(e);localStorage.setItem(TEXT_KEY,teacherRoadmapText);status.textContent="文字已保存，但转换为系统参数失败。请检查后端或模型接口。"}}
function setup(){const zone=document.querySelector(".lab");const cvs=createCanvas(zone.clientWidth,zone.clientHeight);cvs.parent("p5-holder");textFont("PingFang SC");resetGeometry();renderRoadmap();requestOpeningTutorMessage()}function resetGeometry(){lab.mirrorX=width*.56;lab.tableY=height*.70;lab.objectX=lab.mirrorX-lab.objectDistance;lab.objectY=lab.tableY-78}function draw(){drawRoom();drawTable();const imageX=2*lab.mirrorX-lab.objectX,imageY=lab.objectY;if(lab.showRay)drawRays(imageX,imageY);if(lab.showSymmetryLine)drawSymmetry(imageX,imageY);if(lab.showDistance)drawDistance(imageX,imageY);drawMirror();handleDrag();drawObject();drawImage(imageX,imageY);if(lab.showProbeObject)drawProbeObject(imageX,imageY);if(lab.predictionMode)drawPredictionHint();updateInfo(imageX)}function drawRoom(){background(12,19,34);noStroke();fill(18,28,48);rect(0,0,width,lab.tableY+48);fill(9,14,26);rect(0,lab.tableY+48,width,height-lab.tableY-48);stroke(42,55,78,105);for(let x=40;x<width;x+=90)line(x,0,x,lab.tableY+48);for(let y=50;y<lab.tableY+36;y+=70)line(0,y,width,y)}function drawTable(){noStroke();fill(87,58,36);rect(width*.08,lab.tableY-14,width*.84,24,12);fill(58,40,28);rect(width*.08,lab.tableY+8,width*.84,24,8)}function drawMirror(){const x=lab.mirrorX,top=lab.tableY-260,bottom=lab.tableY+14;stroke(180,220,255);strokeWeight(8);line(x,top,x,bottom);noStroke();fill("#bfdbfe");textAlign(CENTER,CENTER);textSize(13);text("平面镜",x,top-28)}function handleDrag(){const over=mouseX>lab.objectX-26&&mouseX<lab.objectX+26&&mouseY>lab.objectY-88&&mouseY<lab.objectY+58;if(mouseIsPressed&&over&&!lab.dragging){lab.dragging=true;lab.dragOffsetX=mouseX-lab.objectX;lab.dragOffsetY=mouseY-lab.objectY}if(mouseIsPressed&&lab.dragging){lab.wasDragging=true;lab.objectX=constrain(mouseX-lab.dragOffsetX,width*.12,lab.mirrorX-80);lab.objectY=constrain(mouseY-lab.dragOffsetY,lab.tableY-255,lab.tableY-55);lab.objectDistance=lab.mirrorX-lab.objectX}if(!mouseIsPressed){if(lab.dragging&&lab.wasDragging)addSystemLog(`学生移动了物体：物距约 ${Math.round(lab.objectDistance)} px，高度约 ${Math.round(lab.tableY-lab.objectY)} px。`,{showInChat:false});lab.dragging=false;lab.wasDragging=false}}function drawObject(){push();translate(lab.objectX,lab.objectY);noStroke();fill("#f87171");rect(-14,-34,28,70,11);fill("#fecaca");ellipse(0,-49,26,30);fill("#e2e8f0");textAlign(CENTER,CENTER);textSize(12);text("真实物体",0,66);pop()}function drawImage(x,y){push();translate(x,y);scale(-1,1);noStroke();fill(74,222,128,70);rect(-14,-34,28,70,11);fill(187,247,208,90);ellipse(0,-49,26,30);pop();noStroke();fill(187,247,208,190);textAlign(CENTER,CENTER);textSize(12);text("镜中像",x,y+66)}function drawDistance(imageX,imageY){const y=max(lab.objectY+82,lab.tableY-42);stroke("#facc15");strokeWeight(2);line(lab.objectX,y,lab.mirrorX,y);line(lab.mirrorX,y+26,imageX,y+26);noStroke();fill("#fde68a");textAlign(CENTER,CENTER);textSize(12);text(`物距 ${Math.round(lab.objectDistance)}`,(lab.objectX+lab.mirrorX)/2,y-18);text(`像距 ${Math.round(lab.objectDistance)}`,(imageX+lab.mirrorX)/2,y+46)}function drawSymmetry(imageX,imageY){drawingContext.setLineDash([6,6]);stroke(167,139,250,180);strokeWeight(2);line(lab.objectX,lab.objectY-49,imageX,imageY-49);drawingContext.setLineDash([]);noStroke();fill("#ddd6fe");textAlign(CENTER,CENTER);textSize(12);text("物体与像关于镜面对称",lab.mirrorX,lab.objectY-66)}function drawProbeObject(x,y){push();translate(x+8,y);noStroke();fill(250,204,21,185);rect(-14,-34,28,70,11);fill("#fde68a");textAlign(CENTER,CENTER);textSize(12);text("验证物体",0,66);pop()}function drawPredictionHint(){noStroke();fill(56,189,248,220);textAlign(CENTER,CENTER);textSize(13);text(lab.promptOverlay||"先预测：如果继续移动真实物体，镜中像会怎样变化？",width/2,34)}function drawRays(imageX,imageY){const eyeX=width*.84,eyeY=lab.tableY-235,hitX=lab.mirrorX;strokeWeight(2);stroke(56,189,248,190);line(lab.objectX,lab.objectY-55,hitX,lab.objectY-55);line(hitX,lab.objectY-55,eyeX,eyeY);drawingContext.setLineDash([6,7]);stroke(74,222,128,130);line(hitX,lab.objectY-55,imageX,imageY-55);drawingContext.setLineDash([]);noStroke();fill("#cbd5e1");ellipse(eyeX,eyeY,28,28);fill("#e2e8f0");textAlign(CENTER,CENTER);textSize(12);text("观察者",eyeX,eyeY+55)}function updateInfo(imageX){document.getElementById("object-distance").textContent=`${Math.round(lab.objectDistance)} px`;document.getElementById("image-distance").textContent=`${Math.round(Math.abs(imageX-lab.mirrorX))} px`;document.getElementById("object-height").textContent=`${Math.round(lab.tableY-lab.objectY)} px`}function getLabState(){const imageX=2*lab.mirrorX-lab.objectX;return{experiment:"plane_mirror",objectX:Math.round(lab.objectX),objectY:Math.round(lab.objectY),imageX:Math.round(imageX),mirrorX:Math.round(lab.mirrorX),objectDistance:Math.round(lab.objectDistance),imageDistance:Math.round(Math.abs(imageX-lab.mirrorX)),objectHeightFromTable:Math.round(lab.tableY-lab.objectY),showDistance:lab.showDistance,showRay:lab.showRay,showProbeObject:lab.showProbeObject,showSymmetryLine:lab.showSymmetryLine,predictionMode:lab.predictionMode,promptOverlay:lab.promptOverlay,currentStageIndex}}
async function requestOpeningTutorMessage(){try{const response=await fetch(`${API_BASE}/api/tutor`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({sessionId:SESSION_ID,studentMessage:"__OPENING__",labState:getLabState(),dialogueHistory:[],roadmap:inquiryRoadmap,currentStageIndex:0})});const data=await response.json();if(data.ok&&data.reply){addTutorMessage(data.reply);applyBackendUpdate(data)}else addTutorMessage("你先观察一下镜子里的像。它看起来在哪里？")}catch{addTutorMessage("你先观察一下镜子里的像。它看起来在哪里？")}}async function sendStudentMessage(){const input=document.getElementById("student-input"),btn=document.getElementById("send-btn"),text=input.value.trim();if(!text)return;addStudentMessage(text);input.value="";btn.disabled=true;btn.textContent="等待";try{const response=await fetch(`${API_BASE}/api/tutor`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({sessionId:SESSION_ID,studentMessage:text,labState:getLabState(),dialogueHistory,roadmap:inquiryRoadmap,currentStageIndex})});const data=await response.json();console.log("AI tutor response:",data);if(!response.ok||!data.ok){addTutorMessage(data.fallback?.reply||"我暂时连接不上导师服务。");return}addTutorMessage(data.reply);applyBackendUpdate(data);if(data.stageProgress?.evidence)addLogEntry("系统",`阶段判断：${data.stageProgress.evidence}`)}catch(e){console.error(e);addTutorMessage("我暂时连接不上后端服务。请确认后端已经运行在 http://localhost:3000。")}finally{btn.disabled=false;btn.textContent="发送"}}function applyBackendUpdate(data){
  if(data.stageProgress){
    if(data.stageProgress.shouldAdvance){
      currentStageIndex=Number(data.stageProgress.nextStageIndex??currentStageIndex);
      currentStageIndex=Math.max(0,Math.min(currentStageIndex,inquiryRoadmap.length-1));
      persistRoadmap();
      renderRoadmap();
      addLogEntry("系统",`阶段推进：${data.stageProgress.evidence||"学生已完成当前阶段并形成结论。"}`);
    }else if(data.stageProgress.evidence){
      addLogEntry("系统",`阶段保持：${data.stageProgress.evidence}`);
    }
  }
  if(data.sceneUpdate)applySceneUpdate(data.sceneUpdate)
}function applySceneUpdate(sceneUpdate){if(!sceneUpdate||typeof sceneUpdate!=="object")return;const changes=[];if(typeof sceneUpdate.predictionMode==="boolean"){lab.predictionMode=sceneUpdate.predictionMode;changes.push(sceneUpdate.predictionMode?"进入预测提示":"退出预测提示")}if(typeof sceneUpdate.promptOverlay==="string")lab.promptOverlay=sceneUpdate.promptOverlay;if(typeof sceneUpdate.showSymmetryLine==="boolean"){lab.showSymmetryLine=sceneUpdate.showSymmetryLine;changes.push(sceneUpdate.showSymmetryLine?"显示对称辅助线":"隐藏对称辅助线")}if(typeof sceneUpdate.showDistance==="boolean"){lab.showDistance=sceneUpdate.showDistance;changes.push(sceneUpdate.showDistance?"开启距离测量":"关闭距离测量")}if(typeof sceneUpdate.showProbeObject==="boolean"){lab.showProbeObject=sceneUpdate.showProbeObject;changes.push(sceneUpdate.showProbeObject?"放置验证物体":"移除验证物体")}if(typeof sceneUpdate.showRay==="boolean"){lab.showRay=sceneUpdate.showRay;changes.push(sceneUpdate.showRay?"开启光线提示":"关闭光线提示")}if(changes.length>0)addSystemLog(`AI 辅助环境更新：${changes.join("，")}。`,{showInChat:false})}function addStudentMessage(text){dialogueHistory.push({role:"student",content:text});addChatBubble("student",text);addLogEntry("学生",text)}function addTutorMessage(text){dialogueHistory.push({role:"tutor",content:text});addChatBubble("tutor",text);addLogEntry("导师",text)}function addSystemLog(text,options={}){const{showInChat=false}=options;if(showInChat)addChatBubble("system",text);addLogEntry("系统",text);postEventLog({role:"system",content:text,labState:getLabState(),currentStageIndex})}function addChatBubble(role,text){const list=document.getElementById("chat-list");if(!list)return;const node=document.createElement("div");node.className=`msg msg-${role}`;node.textContent=text;list.appendChild(node);list.scrollTop=list.scrollHeight}function addLogEntry(role,text){const list=document.getElementById("dialog-log");if(!list)return;const node=document.createElement("div");node.className="log-entry";node.innerHTML=`<span class="log-role">${esc(role)}</span>${esc(text)}`;list.appendChild(node);list.scrollTop=list.scrollHeight}async function postEventLog(event){try{await fetch(`${API_BASE}/api/log`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({sessionId:SESSION_ID,event})})}catch{}}function esc(v){return String(v).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#39;")}document.addEventListener("DOMContentLoaded",()=>{const input=document.getElementById("student-input");if(input)input.addEventListener("keydown",e=>{if(e.key==="Enter")sendStudentMessage()})});window.addEventListener("resize",()=>{const zone=document.querySelector(".lab");resizeCanvas(zone.clientWidth,zone.clientHeight);resetGeometry()});

/* ===== Expected-thinking-behavior + conflict-source route UI patch ===== */
function getStepExpectedBehavior(s){ return s.expectedStudentThinkingBehavior || s.expectedThinkingBehavior || s.studentThinkingBehavior || s.studentAction || s.studentCognitiveState || s.thinkingGoal || ""; }
function getStepConflictSource(s){ return s.conflictSource || s.cognitiveConflictSource || s.conflictTrigger || "无"; }
roadmapToLocalText=function(list){ return (list||[]).map((s)=>[
  `动作：${getStepAction(s)}`,
  `当前实验任务：${getStepTask(s)}`,
  `AI导师行为：${getStepTutorAction(s)}`,
  `期望学生思维行为：${getStepExpectedBehavior(s)}`,
  `冲突来源：${getStepConflictSource(s)}`,
  `推进条件：${getStepAdvanceCondition(s)}`,
  `训练技能：${getStepSkills(s)||"未指定"}`,
  `可用实验辅助：${getStepSupport(s)}`
].join("\n")).join("\n\n"); }
renderDiagram=function(){
  const box=document.getElementById("diagram-view"); if(!box)return;
  const list=getRouteList();
  box.innerHTML=list.map((s,i)=>{
    const conflict = getStepConflictSource(s);
    const conflictHtml = conflict && conflict !== "无" ? `<div class="flow-line"><span class="flow-label-conflict">冲突来源：</span>${esc(conflict)}</div>` : "";
    return `<div class="flow-node">
      <div class="flow-action">动作：${esc(getStepAction(s))}</div>
      <div class="flow-line"><span class="flow-label-task">当前实验任务：</span>${esc(getStepTask(s))}</div>
      <div class="flow-line"><span class="flow-label-tutor">AI导师行为：</span>${esc(getStepTutorAction(s))}</div>
      <div class="flow-line"><span class="flow-label-thinking">期望学生思维行为：</span>${esc(getStepExpectedBehavior(s))}</div>
      ${conflictHtml}
      <div class="flow-line"><span class="flow-label-condition">推进条件：</span>${esc(getStepAdvanceCondition(s))}</div>
      <div class="flow-line"><span class="flow-label-skill">训练技能：</span>${esc(getStepSkills(s)||"未指定")}</div>
    </div>${i<list.length-1?'<div class="flow-arrow">↓</div>':""}`;
  }).join("");
}
renderRoadmap=function(){
  const list=getRouteList();
  const box=document.getElementById("roadmap-preview");
  const status=document.getElementById("roadmap-status");
  if(box){
    if(!list.length){box.className="empty";box.innerHTML="暂无路线图。";return}
    box.className="";
    if(status)status.textContent=`${list.length} 个思维训练步骤`;
    box.innerHTML=list.map((s,i)=>`<div class="stage"><div class="num">${i+1}</div><div><h3>动作：${esc(getStepAction(s))}</h3><p><b>当前实验任务：</b>${esc(getStepTask(s))}</p><p style="color:#86efac;"><b>AI导师行为：</b>${esc(getStepTutorAction(s))}</p><p style="color:#d8b4fe;"><b>期望学生思维行为：</b>${esc(getStepExpectedBehavior(s))}</p><p style="color:#a7f3d0;"><b>训练技能：</b>${esc(getStepSkills(s)||"未指定")}</p></div></div>`).join("");
    renderDiagram(); return;
  }
  const panel=document.getElementById("roadmap-panel");
  if(panel){
    panel.innerHTML=`<div style="font-weight:800;color:#e0f2fe;margin-bottom:8px;">科学思维训练路线</div><div style="color:#94a3b8;margin-bottom:8px;">系统根据学生是否完成当前期望思维行为来推进下一步。</div>`+list.map((s,i)=>{const cls=i<currentStageIndex?"roadmap-done":i===currentStageIndex?"roadmap-current":"roadmap-future";const mark=i<currentStageIndex?"✓":i===currentStageIndex?"→":"○";return `<div class="roadmap-item ${cls}">${mark} ${esc(getStepAction(s)||getStepTitle(s,i))}</div>`}).join("");
  }
}



window.displayMoveName = window.displayMoveName || function(move=""){
  const map={phenomenon_elicitation:"引发现象",observation_focus:"追问解释",prediction_prompt:"引导预测",evidence_prompt:"操作验证",model_construction:"要求建模",explanation_revision:"制造冲突",mechanism_linking:"联系机制",transfer_prompt:"推动迁移"};
  return map[move] || move || "引出思考";
};
window._routeList=function(){ return (typeof inquiryRoadmap !== "undefined" ? inquiryRoadmap : []) || []; };
window._stepAction=function(s){ return window.displayMoveName(s.pedagogicalMove || s.mechanismReference || s.dialogueMove || ""); };
renderDiagram=function(){
  const box=document.getElementById("diagram-view"); if(!box)return;
  const list=window._routeList();
  box.innerHTML=list.map((s,i)=>`<div class="flow-node"><div class="flow-action">动作：${esc(window._stepAction(s))}</div><div class="small">${esc(s.inquiryTask||s.experimentTask||s.thinkingGoal||"")}</div><div style="color:#a7f3d0;font-size:12px;margin-top:6px;">实验辅助：${esc((s.allowedSceneUpdates||[]).map(supportName).join("、")||"无")}</div></div>${i<list.length-1?'<div class="flow-arrow">↓</div>':""}`).join("");
};


window.displayMoveName = window.displayMoveName || function(move=""){
  const map={phenomenon_elicitation:"引发现象",observation_focus:"追问解释",prediction_prompt:"引导预测",evidence_prompt:"操作验证",model_construction:"要求建模",explanation_revision:"制造冲突",mechanism_linking:"联系机制",transfer_prompt:"推动迁移"};
  return map[move] || move || "引出思考";
};
window._routeList=function(){ return (typeof inquiryRoadmap !== "undefined" ? inquiryRoadmap : []) || []; };
window._stepAction=function(s){ return window.displayMoveName(s.pedagogicalMove || s.mechanismReference || s.dialogueMove || ""); };
renderDiagram=function(){
  const box=document.getElementById("diagram-view"); if(!box)return;
  const list=window._routeList();
  box.innerHTML=list.map((s,i)=>`<div class="flow-node"><div class="flow-action">动作：${esc(window._stepAction(s))}</div><div class="small">${esc(s.inquiryTask||s.experimentTask||s.thinkingGoal||"")}</div><div style="color:#a7f3d0;font-size:12px;margin-top:6px;">实验辅助：${esc((s.allowedSceneUpdates||[]).map(supportName).join("、")||"无")}</div></div>${i<list.length-1?'<div class="flow-arrow">↓</div>':""}`).join("");
};


/* ===== Editor dynamic size fix ===== */
if (typeof toggleTextEditor === "function") {
  const __oldToggleTextEditor = toggleTextEditor;
  toggleTextEditor = function(){
    const editor=document.getElementById("teacher-roadmap-text");
    if(!editor)return;
    editor.value=roadmapToLocalText(typeof roadmap !== "undefined" ? roadmap : (typeof inquiryRoadmap !== "undefined" ? inquiryRoadmap : []));
    editor.classList.toggle("editor-collapsed");
    if(!editor.classList.contains("editor-collapsed")){
      editor.style.height="auto";
      const parent=editor.parentElement;
      const available=Math.max(320, (parent?.clientHeight || 720) - 260);
      editor.style.minHeight=available+"px";
      editor.style.height=available+"px";
    }
  };
}


/* ===== action-skill taxonomy display helper ===== */
window.skillLevelForSkill = window.skillLevelForSkill || function(skill=""){
  const map={
    "精确描述与观察技能技能":"基础性思维技能",
    "数量与空间关系运用":"基础性思维技能",
    "问题发现与聚焦与聚焦":"基础性思维技能",
    "模型建构":"核心专属思维技能",
    "演绎推理":"核心专属思维技能",
    "归纳推理":"核心专属思维技能",
    "变量识别与控制":"核心专属思维技能",
    "下操作性定义":"核心专属思维技能",
    "批判性思维与模型修正":"高阶发展性思维技能",
    "创造性思维":"高阶发展性思维技能",
    "高阶迁移与决策":"高阶发展性思维技能"
  };
  return map[skill] || "";
};


function toggleSkillReference(){
  const panel=document.getElementById("skill-reference-panel");
  if(!panel)return;
  panel.style.display = panel.style.display === "none" || !panel.style.display ? "block" : "none";
}


function closeSubModal(id){
  const el=document.getElementById(id);
  if(el)el.style.display="none";
}
function openTextEditModal(){
  const el=document.getElementById("text-edit-modal");
  const editor=document.getElementById("teacher-roadmap-text");
  if(editor){
    const list=(typeof roadmap!=="undefined"?roadmap:(typeof inquiryRoadmap!=="undefined"?inquiryRoadmap:[]))||[];
    editor.value=typeof roadmapToLocalText==="function"?roadmapToLocalText(list):"";
  }
  if(el)el.style.display="flex";
}
function saveTeacherTextAndClose(){
  const editor=document.getElementById("teacher-roadmap-text");
  if(editor){
    window.teacherText=editor.value;
    try{localStorage.setItem("inquiryRoadmapTeacherText", editor.value);}catch(e){}
  }
  closeSubModal("text-edit-modal");
}
function openSkillReferenceModal(){
  const el=document.getElementById("skill-reference-modal");
  if(el)el.style.display="flex";
}
function openVisualReferenceModal(){
  renderVisualReferenceGrid();
  const el=document.getElementById("visual-reference-modal");
  if(el)el.style.display="flex";
}
function mirrorVisualSvg(type){
  if(type==="mirror_symmetry"){
    return `<svg class="visual-svg" viewBox="0 0 320 180" xmlns="http://www.w3.org/2000/svg">
      <rect width="320" height="180" fill="#f8fafc"/>
      <line x1="160" y1="25" x2="160" y2="155" stroke="#0f172a" stroke-width="5"/>
      <rect x="78" y="80" width="30" height="50" fill="#ef4444" rx="5"/>
      <rect x="212" y="80" width="30" height="50" fill="none" stroke="#ef4444" stroke-dasharray="6 4" stroke-width="3" rx="5"/>
      <line x1="93" y1="138" x2="160" y2="138" stroke="#0284c7" stroke-width="3" marker-end="url(#a)"/>
      <line x1="160" y1="138" x2="227" y2="138" stroke="#0284c7" stroke-width="3" marker-end="url(#a)"/>
      <text x="96" y="157" font-size="14" fill="#0f172a">物距</text><text x="210" y="157" font-size="14" fill="#0f172a">像距</text>
      <defs><marker id="a" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto"><path d="M0,0 L0,6 L7,3 z" fill="#0284c7"/></marker></defs>
    </svg>`;
  }
  if(type==="mirror_probe"){
    return `<svg class="visual-svg" viewBox="0 0 320 180" xmlns="http://www.w3.org/2000/svg">
      <rect width="320" height="180" fill="#f8fafc"/>
      <line x1="170" y1="25" x2="170" y2="155" stroke="#0f172a" stroke-width="5"/>
      <rect x="74" y="88" width="34" height="42" fill="#ef4444" rx="5"/>
      <rect x="232" y="88" width="34" height="42" fill="none" stroke="#ef4444" stroke-dasharray="6 4" stroke-width="3" rx="5"/>
      <path d="M30 100 C70 92, 105 95, 135 104" stroke="#f59e0b" stroke-width="9" fill="none" stroke-linecap="round"/>
      <line x1="135" y1="104" x2="166" y2="104" stroke="#f59e0b" stroke-width="5"/>
      <text x="185" y="105" font-size="38" fill="#ef4444">×</text>
      <text x="50" y="158" font-size="14" fill="#0f172a">手只能碰到镜面前方</text>
    </svg>`;
  }
  if(type==="mirror_ray"){
    return `<svg class="visual-svg" viewBox="0 0 320 180" xmlns="http://www.w3.org/2000/svg">
      <rect width="320" height="180" fill="#f8fafc"/>
      <line x1="170" y1="20" x2="170" y2="160" stroke="#0f172a" stroke-width="5"/>
      <circle cx="75" cy="100" r="16" fill="#ef4444"/>
      <circle cx="265" cy="100" r="16" fill="none" stroke="#ef4444" stroke-dasharray="6 4" stroke-width="3"/>
      <path d="M75 100 L170 55 L255 100" fill="none" stroke="#dc2626" stroke-width="3"/>
      <path d="M170 55 L265 100" fill="none" stroke="#dc2626" stroke-width="2" stroke-dasharray="5 5"/>
      <path d="M75 100 L170 130 L255 100" fill="none" stroke="#2563eb" stroke-width="3"/>
      <path d="M170 130 L265 100" fill="none" stroke="#2563eb" stroke-width="2" stroke-dasharray="5 5"/>
      <text x="52" y="33" font-size="14" fill="#0f172a">反射光线的反向延长线相交形成虚像</text>
    </svg>`;
  }
  if(type==="mirror_move"){
    return `<svg class="visual-svg" viewBox="0 0 320 180" xmlns="http://www.w3.org/2000/svg">
      <rect width="320" height="180" fill="#f8fafc"/>
      <line x1="160" y1="25" x2="160" y2="155" stroke="#0f172a" stroke-width="5"/>
      <rect x="65" y="90" width="24" height="36" fill="#ef4444" rx="4"/>
      <rect x="108" y="90" width="24" height="36" fill="#ef4444" opacity=".55" rx="4"/>
      <rect x="188" y="90" width="24" height="36" fill="none" stroke="#ef4444" stroke-dasharray="6 4" stroke-width="3" rx="4"/>
      <rect x="231" y="90" width="24" height="36" fill="none" stroke="#ef4444" stroke-dasharray="6 4" stroke-width="3" opacity=".55" rx="4"/>
      <path d="M88 75 L128 75" stroke="#0284c7" stroke-width="3" marker-end="url(#b)"/>
      <path d="M212 75 L252 75" stroke="#0284c7" stroke-width="3" marker-end="url(#b)"/>
      <text x="83" y="150" font-size="14" fill="#0f172a">物体移动</text><text x="203" y="150" font-size="14" fill="#0f172a">像同步变化</text>
      <defs><marker id="b" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto"><path d="M0,0 L0,6 L7,3 z" fill="#0284c7"/></marker></defs>
    </svg>`;
  }
  return `<svg class="visual-svg" viewBox="0 0 320 180" xmlns="http://www.w3.org/2000/svg">
    <rect width="320" height="180" fill="#f8fafc"/>
    <line x1="160" y1="25" x2="160" y2="155" stroke="#0f172a" stroke-width="5"/>
    <rect x="78" y="82" width="32" height="48" fill="#ef4444" rx="5"/>
    <rect x="210" y="82" width="32" height="48" fill="none" stroke="#ef4444" stroke-dasharray="6 4" stroke-width="3" rx="5"/>
    <path d="M110 98 C140 78, 185 78, 210 98" stroke="#0284c7" stroke-width="3" fill="none" stroke-dasharray="5 4"/>
    <text x="80" y="155" font-size="14" fill="#0f172a">物体</text><text x="207" y="155" font-size="14" fill="#0f172a">镜后虚像</text>
  </svg>`;
}
function visualTypeForStep(step){
  const text=[step.pedagogicalMove,step.title,step.experimentTask,step.tutorAction,(step.targetThinkingSkills||[]).join("、")].join(" ");
  if(/光|反射|延长线|机制/.test(text))return "mirror_ray";
  if(/触碰|碰不到|验证物体|冲突/.test(text))return "mirror_probe";
  if(/距离|等距|对称|物距|像距/.test(text))return "mirror_symmetry";
  if(/移动|改变位置|同步/.test(text))return "mirror_move";
  return "mirror_object_image";
}
function renderVisualReferenceGrid(){
  const box=document.getElementById("visual-reference-grid");
  if(!box)return;
  const list=(typeof roadmap!=="undefined"?roadmap:(typeof inquiryRoadmap!=="undefined"?inquiryRoadmap:[]))||[];
  const data=list.length?list:[
    {pedagogicalMove:"引发现象",experimentTask:"观察镜中像的位置和可见性。"},
    {pedagogicalMove:"操作验证",experimentTask:"比较物距和像距，观察对称关系。"},
    {pedagogicalMove:"制造冲突",experimentTask:"尝试触碰镜后的像，发现它不可触碰。"},
    {pedagogicalMove:"追问解释",experimentTask:"用光的反射解释虚像形成。"}
  ];
  box.innerHTML=data.map((s,i)=>{
    const type=visualTypeForStep(s);
    const title=s.pedagogicalMove||s.title||`步骤 ${i+1}`;
    const caption=s.experimentTask||s.inquiryTask||s.tutorAction||"";
    return `<div class="visual-tile"><div class="visual-tile-title">${i+1}. ${esc(title)}</div>${mirrorVisualSvg(type)}<div class="visual-caption">${esc(caption)}</div></div>`;
  }).join("");
}


/* ===== Lab route sync + native canvas fallback ===== */
function getCurrentRoute(){
  return normalizeRouteForLab(inquiryRoadmap && inquiryRoadmap.length ? inquiryRoadmap : loadRoadmap());
}
function getStageLabel(s,i){
  return s.pedagogicalMove || s.mechanismReference || s.title || s.stageName || `步骤 ${i+1}`;
}
renderRoadmap=function(){
  inquiryRoadmap=getCurrentRoute();
  const panel=document.getElementById("roadmap-panel");
  if(!panel)return;
  panel.innerHTML=`<div style="font-weight:800;color:#e0f2fe;margin-bottom:8px;">科学思维训练路线</div><div style="color:#94a3b8;margin-bottom:8px;">AI 导师会严格按照左侧生成并保存的路线推进教学。</div>`+
    inquiryRoadmap.map((s,i)=>{
      const cls=i<currentStageIndex?"roadmap-done":i===currentStageIndex?"roadmap-current":"roadmap-future";
      const mark=i<currentStageIndex?"✓":i===currentStageIndex?"→":"○";
      const task=s.inquiryTask||s.experimentTask||s.thinkingGoal||"";
      return `<div class="roadmap-item ${cls}">${mark} ${esc(getStageLabel(s,i))}<div style="font-size:12px;color:#94a3b8;margin-top:4px;">${esc(task)}</div></div>`;
    }).join("");
};
function ensureLabVisible(){
  const holder=document.getElementById("p5-holder");
  if(!holder)return;
  const hasCanvas=holder.querySelector("canvas");
  if(hasCanvas)return;
  const canvas=document.createElement("canvas");
  canvas.width=Math.max(640,holder.clientWidth||800);
  canvas.height=Math.max(420,holder.clientHeight||560);
  canvas.style.width="100%";
  canvas.style.height="100%";
  holder.appendChild(canvas);
  const ctx=canvas.getContext("2d");
  drawNativeMirrorLab(ctx,canvas.width,canvas.height);
}
function drawNativeMirrorLab(ctx,w,h){
  ctx.clearRect(0,0,w,h);
  const mirrorX=w*0.56, tableY=h*0.72;
  const objectX=mirrorX-240, imageX=mirrorX+240;
  const objectY=tableY-110, objH=96, objW=42;
  const imageY=objectY;

  const grd=ctx.createLinearGradient(0,0,0,h);
  grd.addColorStop(0,"#e0f2fe");
  grd.addColorStop(.55,"#f8fafc");
  grd.addColorStop(.56,"#d6b48c");
  grd.addColorStop(1,"#b08968");
  ctx.fillStyle=grd;ctx.fillRect(0,0,w,h);

  ctx.fillStyle="rgba(15,23,42,.08)";
  ctx.fillRect(0,tableY,w,h-tableY);

  // mirror
  ctx.fillStyle="#dbeafe";
  ctx.strokeStyle="#0f172a";
  ctx.lineWidth=4;
  ctx.fillRect(mirrorX-8,80,16,tableY-60);
  ctx.strokeRect(mirrorX-8,80,16,tableY-60);
  ctx.fillStyle="#38bdf8";
  ctx.fillRect(mirrorX+7,82,3,tableY-64);

  // real object
  ctx.fillStyle="#ef4444";
  roundRect(ctx,objectX-objW/2,objectY,objW,objH,8,true,false);
  ctx.fillStyle="#f59e0b";
  ctx.beginPath();ctx.ellipse(objectX,objectY-16,13,23,0,0,Math.PI*2);ctx.fill();
  ctx.fillStyle="#fde68a";
  ctx.beginPath();ctx.ellipse(objectX,objectY-18,5,12,0,0,Math.PI*2);ctx.fill();

  // virtual image
  ctx.save();
  ctx.globalAlpha=.42;
  ctx.setLineDash([9,7]);
  ctx.strokeStyle="#ef4444";
  ctx.lineWidth=4;
  roundRect(ctx,imageX-objW/2,imageY,objW,objH,8,false,true);
  ctx.beginPath();ctx.ellipse(imageX,imageY-16,13,23,0,0,Math.PI*2);ctx.stroke();
  ctx.restore();

  // distance arrows
  ctx.strokeStyle="#0284c7";
  ctx.lineWidth=3;
  drawArrow(ctx,objectX,tableY+35,mirrorX-12,tableY+35);
  drawArrow(ctx,mirrorX+12,tableY+35,imageX,tableY+35);
  ctx.fillStyle="#0f172a";
  ctx.font="20px Microsoft YaHei";
  ctx.fillText("物距", (objectX+mirrorX)/2-20, tableY+62);
  ctx.fillText("像距", (imageX+mirrorX)/2-20, tableY+62);

  // route hint
  const stage=inquiryRoadmap[currentStageIndex]||{};
  ctx.fillStyle="rgba(2,6,23,.76)";
  roundRect(ctx,24,24,Math.min(560,w-48),110,16,true,false);
  ctx.fillStyle="#e0f2fe";
  ctx.font="bold 24px Microsoft YaHei";
  ctx.fillText("当前教学动作："+(getStageLabel(stage,currentStageIndex)||"引导观察"),46,62);
  ctx.font="18px Microsoft YaHei";
  wrapText(ctx,stage.inquiryTask||stage.experimentTask||"拖动物体，观察镜中像的位置变化。",46,96,Math.min(500,w-90),26);
}
function roundRect(ctx,x,y,w,h,r,fill,stroke){
  ctx.beginPath();
  ctx.moveTo(x+r,y);ctx.lineTo(x+w-r,y);ctx.quadraticCurveTo(x+w,y,x+w,y+r);
  ctx.lineTo(x+w,y+h-r);ctx.quadraticCurveTo(x+w,y+h,x+w-r,y+h);
  ctx.lineTo(x+r,y+h);ctx.quadraticCurveTo(x,y+h,x,y+h-r);
  ctx.lineTo(x,y+r);ctx.quadraticCurveTo(x,y,x+r,y);ctx.closePath();
  if(fill)ctx.fill();if(stroke)ctx.stroke();
}
function drawArrow(ctx,x1,y1,x2,y2){
  ctx.beginPath();ctx.moveTo(x1,y1);ctx.lineTo(x2,y2);ctx.stroke();
  const a=Math.atan2(y2-y1,x2-x1),len=10;
  ctx.beginPath();ctx.moveTo(x2,y2);ctx.lineTo(x2-len*Math.cos(a-Math.PI/6),y2-len*Math.sin(a-Math.PI/6));ctx.lineTo(x2-len*Math.cos(a+Math.PI/6),y2-len*Math.sin(a+Math.PI/6));ctx.closePath();ctx.fillStyle="#0284c7";ctx.fill();
}
function wrapText(ctx,text,x,y,maxWidth,lineHeight){
  const words=String(text).split("");
  let line="";
  for(const ch of words){
    const test=line+ch;
    if(ctx.measureText(test).width>maxWidth&&line){
      ctx.fillText(line,x,y);line=ch;y+=lineHeight;
    }else line=test;
  }
  if(line)ctx.fillText(line,x,y);
}
window.addEventListener("DOMContentLoaded",()=>{
  inquiryRoadmap=getCurrentRoute();
  renderRoadmap();
  setTimeout(ensureLabVisible,700);
});


/* ===== Lab single source route fix ===== */
window.ROUTE_KEYS = {
  roadmap: "inquiryRoadmap",
  teacherText: "inquiryRoadmapTeacherText",
  routeMeta: "routeMeta",
  stage: "currentStageIndex"
};

function normalizeRouteForStorage(list){
  return (list || []).map((s,i)=>({
    id:s.id || `step_${i+1}`,
    title:s.title || s.stageName || `步骤 ${i+1}`,
    stageName:s.stageName || s.title || `步骤 ${i+1}`,
    pedagogicalMove:s.pedagogicalMove || s.mechanismReference || s.dialogueMove || "",
    mechanismReference:s.mechanismReference || s.pedagogicalMove || "",
    experimentTask:s.experimentTask || s.inquiryTask || "",
    inquiryTask:s.inquiryTask || s.experimentTask || "",
    tutorAction:s.tutorAction || s.aiTutorAction || s.starterPrompt || "",
    starterPrompt:s.starterPrompt || s.tutorAction || s.aiTutorAction || "",
    expectedStudentThinkingBehavior:s.expectedStudentThinkingBehavior || s.expectedThinkingBehavior || s.studentThinkingBehavior || s.thinkingGoal || "",
    expectedThinkingBehavior:s.expectedThinkingBehavior || s.expectedStudentThinkingBehavior || s.studentThinkingBehavior || s.thinkingGoal || "",
    thinkingGoal:s.thinkingGoal || s.expectedStudentThinkingBehavior || s.expectedThinkingBehavior || "",
    advanceCondition:s.advanceCondition || (Array.isArray(s.completionEvidence)?s.completionEvidence.join("；"):""),
    completionEvidence:Array.isArray(s.completionEvidence)?s.completionEvidence:(s.advanceCondition?[s.advanceCondition]:[]),
    targetThinkingSkills:Array.isArray(s.targetThinkingSkills)?s.targetThinkingSkills:[],
    allowedSceneUpdates:Array.isArray(s.allowedSceneUpdates)?s.allowedSceneUpdates:[],
    requiredMaterials:Array.isArray(s.requiredMaterials)?s.requiredMaterials:[],
    sourceTaskIds:Array.isArray(s.sourceTaskIds)?s.sourceTaskIds:[],
    conflictSource:s.conflictSource || "",
    dialogueMove:s.dialogueMove || s.pedagogicalMove || s.mechanismReference || ""
  }));
}

function readCanonicalRoadmap(){
  try{
    const raw=localStorage.getItem(window.ROUTE_KEYS.roadmap);
    const parsed=raw?JSON.parse(raw):[];
    if(Array.isArray(parsed)&&parsed.length) return normalizeRouteForStorage(parsed);
  }catch(e){}
  return normalizeRouteForStorage(typeof defaultRoadmap==="function" ? defaultRoadmap() : []);
}

function forceCanonicalRoute(){
  window.inquiryRoadmap = readCanonicalRoadmap();
  window.currentStageIndex = Math.max(0, Math.min(Number(localStorage.getItem(window.ROUTE_KEYS.stage)||"0")||0, window.inquiryRoadmap.length-1));
  localStorage.setItem(window.ROUTE_KEYS.stage, String(window.currentStageIndex));
  return window.inquiryRoadmap;
}

function stageNameForDisplay(s,i){
  return s.pedagogicalMove || s.mechanismReference || s.title || s.stageName || `步骤 ${i+1}`;
}

/* override route loader and renderer */
loadRoadmap=function(){
  return readCanonicalRoadmap();
};

renderRoadmap=function(){
  forceCanonicalRoute();
  const panel=document.getElementById("roadmap-panel");
  if(!panel)return;
  panel.innerHTML=`<div style="font-weight:800;color:#e0f2fe;margin-bottom:8px;">科学思维训练路线</div><div style="color:#94a3b8;margin-bottom:8px;">当前实验严格使用首页保存的同一条路线。</div>`+
    inquiryRoadmap.map((s,i)=>{
      const cls=i<currentStageIndex?"roadmap-done":i===currentStageIndex?"roadmap-current":"roadmap-future";
      const mark=i<currentStageIndex?"✓":i===currentStageIndex?"→":"○";
      const task=s.experimentTask||s.inquiryTask||s.thinkingGoal||"";
      return `<div class="roadmap-item ${cls}">${mark} ${esc(stageNameForDisplay(s,i))}<div style="font-size:12px;color:#94a3b8;margin-top:4px;line-height:1.45;">${esc(task)}</div></div>`;
    }).join("");
};

/* ensure tutor always receives canonical route */
const __oldRequestOpeningTutorMessage_singleSource = typeof requestOpeningTutorMessage==="function" ? requestOpeningTutorMessage : null;
requestOpeningTutorMessage=async function(){
  forceCanonicalRoute();
  try{
    const response=await fetch(`${API_BASE}/api/tutor`,{
      method:"POST",
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify({
        sessionId:SESSION_ID,
        studentMessage:"__OPENING__",
        labState:getLabState(),
        dialogueHistory:[],
        roadmap:inquiryRoadmap,
        currentStageIndex:currentStageIndex
      })
    });
    const data=await response.json();
    if(data.ok&&data.reply){
      addTutorMessage(data.reply);
      applyBackendUpdate(data);
    }else{
      const first=inquiryRoadmap[0]||{};
      addTutorMessage(first.tutorAction||first.starterPrompt||"你先观察一下镜子里的像，它看起来在哪里？");
    }
  }catch(e){
    const first=inquiryRoadmap[0]||{};
    addTutorMessage(first.tutorAction||first.starterPrompt||"你先观察一下镜子里的像，它看起来在哪里？");
  }
};

const __oldSendStudentMessage_singleSource = typeof sendStudentMessage==="function" ? sendStudentMessage : null;
sendStudentMessage=async function(){
  forceCanonicalRoute();
  const input=document.getElementById("student-input"),btn=document.getElementById("send-btn"),text=input.value.trim();
  if(!text)return;
  addStudentMessage(text);
  input.value="";
  btn.disabled=true;
  btn.textContent="思考中...";
  try{
    const response=await fetch(`${API_BASE}/api/tutor`,{
      method:"POST",
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify({
        sessionId:SESSION_ID,
        studentMessage:text,
        labState:getLabState(),
        dialogueHistory,
        roadmap:inquiryRoadmap,
        currentStageIndex
      })
    });
    const data=await response.json();
    if(data.ok){
      addTutorMessage(data.reply);
      applyBackendUpdate(data);
    }else if(data.fallback){
      addTutorMessage(data.fallback.reply);
      applyBackendUpdate(data.fallback);
    }else{
      addTutorMessage("我现在有点卡住了。你可以先说说你观察到了什么？");
    }
  }catch(e){
    addTutorMessage("我暂时连不上后端。你可以先观察：物体移动时，镜中的像发生了什么变化？");
  }finally{
    btn.disabled=false;
    btn.textContent="发送";
  }
};

/* initialize with canonical route before p5 setup runs */
forceCanonicalRoute();


/* ===== Final lab route/modal/sidebar fix ===== */
function labNormalizeRoute(list){
  return (list || []).map((s,i)=>({
    id:s.id || `step_${i+1}`,
    title:s.title || s.stageName || `步骤 ${i+1}`,
    stageName:s.stageName || s.title || `步骤 ${i+1}`,
    pedagogicalMove:s.pedagogicalMove || s.mechanismReference || s.dialogueMove || "",
    mechanismReference:s.mechanismReference || s.pedagogicalMove || "",
    experimentTask:s.experimentTask || s.inquiryTask || "",
    inquiryTask:s.inquiryTask || s.experimentTask || "",
    tutorAction:s.tutorAction || s.aiTutorAction || s.starterPrompt || "",
    starterPrompt:s.starterPrompt || s.tutorAction || s.aiTutorAction || "",
    expectedStudentThinkingBehavior:s.expectedStudentThinkingBehavior || s.expectedThinkingBehavior || s.studentThinkingBehavior || s.thinkingGoal || "",
    expectedThinkingBehavior:s.expectedThinkingBehavior || s.expectedStudentThinkingBehavior || s.studentThinkingBehavior || s.thinkingGoal || "",
    thinkingGoal:s.thinkingGoal || s.expectedStudentThinkingBehavior || s.expectedThinkingBehavior || "",
    advanceCondition:s.advanceCondition || (Array.isArray(s.completionEvidence)?s.completionEvidence.join("；"):""),
    completionEvidence:Array.isArray(s.completionEvidence)?s.completionEvidence:(s.advanceCondition?[s.advanceCondition]:[]),
    targetThinkingSkills:Array.isArray(s.targetThinkingSkills)?s.targetThinkingSkills:[],
    allowedSceneUpdates:Array.isArray(s.allowedSceneUpdates)?s.allowedSceneUpdates:[],
    conflictSource:s.conflictSource || "",
    dialogueMove:s.dialogueMove || s.pedagogicalMove || s.mechanismReference || ""
  }));
}
function labGetSavedRoute(){
  try{
    const raw=localStorage.getItem("inquiryRoadmap");
    const parsed=raw?JSON.parse(raw):[];
    if(Array.isArray(parsed)&&parsed.length)return labNormalizeRoute(parsed);
  }catch(e){}
  return labNormalizeRoute(typeof defaultRoadmap==="function"?defaultRoadmap():[]);
}
function labSaveRoute(route){
  const clean=labNormalizeRoute(route && route.length ? route : labGetSavedRoute());
  window.inquiryRoadmap=clean;
  localStorage.setItem("inquiryRoadmap",JSON.stringify(clean));
  localStorage.setItem("inquiryRoadmapTeacherText",labRouteToText(clean));
  localStorage.setItem("currentStageIndex",String(window.currentStageIndex||0));
  return clean;
}
function labRouteToText(route){
  return labNormalizeRoute(route).map((s,i)=>{
    const lines=[
      `步骤 ${i+1}：${s.pedagogicalMove || s.title}`,
      `当前实验任务：${s.experimentTask || s.inquiryTask}`,
      `AI导师行为：${s.tutorAction || s.starterPrompt}`,
      `期望学生思维行为：${s.expectedStudentThinkingBehavior || s.expectedThinkingBehavior}`,
      `推进条件：${s.advanceCondition}`,
      `训练技能：${(s.targetThinkingSkills||[]).join("、") || "未指定"}`,
      `可用实验辅助：${(s.allowedSceneUpdates||[]).map(typeof supportName==="function"?supportName:(x=>x)).join("、") || "无"}`
    ];
    if(s.conflictSource)lines.splice(4,0,`冲突来源：${s.conflictSource}`);
    return lines.join("\n");
  }).join("\n\n");
}
function labStageLabel(s,i){
  return s.pedagogicalMove || s.title || s.stageName || `步骤 ${i+1}`;
}
function labTask(s){
  return s.experimentTask || s.inquiryTask || s.thinkingGoal || "";
}

/* override right sidebar to avoid covering chat */
renderRoadmap=function(){
  window.inquiryRoadmap=labGetSavedRoute();
  window.currentStageIndex=Math.max(0,Math.min(Number(localStorage.getItem("currentStageIndex")||window.currentStageIndex||0)||0,window.inquiryRoadmap.length-1));
  const panel=document.getElementById("roadmap-panel");
  if(!panel)return;
  panel.innerHTML=`<div style="font-weight:800;color:#e0f2fe;margin-bottom:8px;">科学思维训练路线</div>
  <div style="color:#94a3b8;margin-bottom:8px;font-size:12px;">当前实验使用首页保存的同一条路线。完整内容请点右上角“查看 / 修改路线”。</div>`+
  window.inquiryRoadmap.map((s,i)=>{
    const cls=i<window.currentStageIndex?"roadmap-done":i===window.currentStageIndex?"roadmap-current":"roadmap-future";
    const mark=i<window.currentStageIndex?"✓":i===window.currentStageIndex?"→":"○";
    return `<div class="roadmap-item ${cls}">${mark} ${esc(labStageLabel(s,i))}<div style="font-size:12px;color:#94a3b8;margin-top:4px;line-height:1.45;">${esc(labTask(s))}</div></div>`;
  }).join("");
};

/* route modal: same content as saved route */
function labRenderRouteModalContent(){
  const route=labGetSavedRoute();
  const box=document.getElementById("diagram-view");
  if(box){
    box.innerHTML=route.map((s,i)=>`<div class="flow-node">
      <div class="flow-action">动作：${esc(labStageLabel(s,i))}</div>
      <div class="flow-line"><span class="flow-label-task">当前实验任务：</span>${esc(labTask(s))}</div>
      <div class="flow-line"><span class="flow-label-tutor">AI导师行为：</span>${esc(s.tutorAction||s.starterPrompt||"")}</div>
      <div class="flow-line"><span class="flow-label-thinking">期望学生思维行为：</span>${esc(s.expectedStudentThinkingBehavior||s.expectedThinkingBehavior||"")}</div>
      ${s.conflictSource?`<div class="flow-line"><span class="flow-label-conflict">冲突来源：</span>${esc(s.conflictSource)}</div>`:""}
      <div class="flow-line"><span class="flow-label-condition">推进条件：</span>${esc(s.advanceCondition||"")}</div>
      <div class="flow-line"><span class="flow-label-skill">训练技能：</span>${esc((s.targetThinkingSkills||[]).join("、")||"未指定")}</div>
    </div>${i<route.length-1?'<div class="flow-arrow">↓</div>':""}`).join("");
  }
  const summary=document.getElementById("route-summary-panel");
  const meta=JSON.parse(localStorage.getItem("routeMeta")||"{}");
  if(summary){
    const skills=[...new Set(route.flatMap(s=>s.targetThinkingSkills||[]))];
    summary.innerHTML=`<div class="route-summary-title">实验标题：${esc(meta.experimentTitle||"平面镜成像实验")}</div>
    <div class="route-summary-section"><b style="color:#e0f2fe;">路线说明</b><div class="small" style="margin-top:8px;color:#cbd5e1;font-size:13px;">${esc(meta.designRationale||"本路线来自首页生成并保存的科学思维训练路线。")}</div></div>
    <div class="route-summary-section"><b style="color:#e0f2fe;">重点训练的科学思维技能</b><br/>${skills.map(s=>`<span class="skill-chip">${esc(s)}</span>`).join("")}</div>`;
  }
}

openRoadmapModal=function(){
  window.inquiryRoadmap=labGetSavedRoute();
  labRenderRouteModalContent();
  const modal=document.getElementById("roadmap-modal");
  if(modal)modal.style.display="flex";
};
saveRoadmap=function(){
  labSaveRoute(labGetSavedRoute());
  renderRoadmap();
  alert("路线已保存。AI 导师会继续按这条路线教学。");
};
openTextEditModal=function(){
  const route=labGetSavedRoute();
  const editor=document.getElementById("teacher-roadmap-text");
  if(editor)editor.value=labRouteToText(route);
  const el=document.getElementById("text-edit-modal");
  if(el)el.style.display="flex";
};
saveTeacherTextAndClose=function(){
  const editor=document.getElementById("teacher-roadmap-text");
  if(editor)localStorage.setItem("inquiryRoadmapTeacherText",editor.value);
  if(typeof closeSubModal==="function")closeSubModal("text-edit-modal");
};
openSkillReferenceModal=function(){
  const el=document.getElementById("skill-reference-modal");
  if(el)el.style.display="flex";
};
openVisualReferenceModal=function(){
  if(typeof renderVisualReferenceGrid==="function")renderVisualReferenceGrid();
  const el=document.getElementById("visual-reference-modal");
  if(el)el.style.display="flex";
};

/* tutor requests always use saved route */
requestOpeningTutorMessage=async function(){
  window.inquiryRoadmap=labGetSavedRoute();
  window.currentStageIndex=0;
  localStorage.setItem("currentStageIndex","0");
  renderRoadmap();
  try{
    const response=await fetch(`${API_BASE}/api/tutor`,{
      method:"POST",
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify({sessionId:SESSION_ID,studentMessage:"__OPENING__",labState:getLabState(),dialogueHistory:[],roadmap:window.inquiryRoadmap,currentStageIndex:0})
    });
    const data=await response.json();
    if(data.ok&&data.reply){addTutorMessage(data.reply);applyBackendUpdate(data);}
    else{const first=window.inquiryRoadmap[0]||{};addTutorMessage(first.tutorAction||first.starterPrompt||"你先观察一下镜子里的像。");}
  }catch(e){
    const first=window.inquiryRoadmap[0]||{};
    addTutorMessage(first.tutorAction||first.starterPrompt||"你先观察一下镜子里的像。");
  }
};
sendStudentMessage=async function(){
  window.inquiryRoadmap=labGetSavedRoute();
  const input=document.getElementById("student-input"),btn=document.getElementById("send-btn"),text=input.value.trim();
  if(!text)return;
  addStudentMessage(text);input.value="";btn.disabled=true;btn.textContent="思考中...";
  try{
    const response=await fetch(`${API_BASE}/api/tutor`,{
      method:"POST",
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify({sessionId:SESSION_ID,studentMessage:text,labState:getLabState(),dialogueHistory,roadmap:window.inquiryRoadmap,currentStageIndex:window.currentStageIndex||0})
    });
    const data=await response.json();
    if(data.ok){addTutorMessage(data.reply);applyBackendUpdate(data);}
    else if(data.fallback){addTutorMessage(data.fallback.reply);applyBackendUpdate(data.fallback);}
    else addTutorMessage("我现在有点卡住了。你可以先说说你观察到了什么？");
  }catch(e){addTutorMessage("我暂时连不上后端。你可以先观察：物体移动时，镜中的像发生了什么变化？");}
  finally{btn.disabled=false;btn.textContent="发送";}
};

window.addEventListener("DOMContentLoaded",()=>{window.inquiryRoadmap=labGetSavedRoute();renderRoadmap();});


/* ===== Material-driven object rendering for AI tutor lab =====
   The virtual lab now reads apparatus/material type from core concept strategy / routeMeta.
   For the plane-mirror experiment, if the concept strategy contains 蜡烛/candle, the draggable object and its image are rendered as a candle.
*/
(function(){
  const CONCEPT_KEY = "coreConceptExternalizationStrategy_v4_llm_generated_only";
  const LAB_ENV_KEY = "labEnvironmentConfig";

  function safeJson(raw, fallback=null){
    try{return raw ? JSON.parse(raw) : fallback;}catch(e){return fallback;}
  }

  function getSavedConceptStrategy(){
    const meta = safeJson(localStorage.getItem("routeMeta"), {}) || {};
    if(meta.conceptStrategy) return meta.conceptStrategy;
    const stored = safeJson(localStorage.getItem(CONCEPT_KEY), null);
    return stored || null;
  }

  function collectText(value, out=[]){
    if(!value) return out;
    if(Array.isArray(value)){ value.forEach(v=>collectText(v,out)); return out; }
    if(typeof value === "object"){ Object.values(value).forEach(v=>collectText(v,out)); return out; }
    out.push(String(value));
    return out;
  }

  function inferLabEnvironmentConfig(){
    const saved = safeJson(localStorage.getItem(LAB_ENV_KEY), null);
    const strategy = getSavedConceptStrategy();
    const meta = safeJson(localStorage.getItem("routeMeta"), {}) || {};
    const texts = [];
    collectText(saved?.materials || [], texts);
    collectText(saved?.materialsText || "", texts);
    collectText(strategy?.materials || [], texts);
    collectText(strategy?.recommendedMaterials || [], texts);
    collectText(strategy?.apparatus || [], texts);
    collectText(strategy?.externalizationTasks || [], texts);
    collectText(strategy?.coreConcept || "", texts);
    collectText(strategy?.conceptReasoning || "", texts);
    collectText(meta?.experimentTitle || "", texts);
    const text = texts.join(" ");

    const hasCandle = /蜡烛|烛|candle/i.test(text);
    const hasPaper = /白纸|纸屏|光屏|纸|paper|screen/i.test(text) || !!saved?.showPaper;
    const hasRuler = /刻度尺|直尺|尺|ruler|scale/i.test(text) || !!saved?.showRuler;

    // For plane-mirror image formation, a candle is the default concrete object if the strategy does not specify a better one.
    const realObjectType = hasCandle || !saved?.realObjectType ? "candle" : saved.realObjectType;
    const realObjectLabel = realObjectType === "candle" ? "蜡烛" : (saved?.realObjectLabel || "真实物体");

    return {
      source:"conceptStrategy_or_routeMeta",
      conceptStrategy: strategy,
      realObjectType,
      realObjectLabel,
      showPaper: hasPaper,
      showRuler: hasRuler,
      materialsText: text
    };
  }

  function refreshLabEnvironmentFromConcept(){
    const config = inferLabEnvironmentConfig();
    window.labEnvironmentConfig = config;
    if(typeof lab === "object" && lab){
      lab.realObjectType = config.realObjectType;
      lab.realObjectLabel = config.realObjectLabel;
      // config.showPaper/showRuler means the apparatus exists in the experiment registry.
      // It must NOT make the apparatus visible immediately. Visibility is controlled
      // by the current stage activeMaterials / sceneUpdate, otherwise the lab breaks
      // the original “corresponding apparatus appears in the corresponding stage” rule.
      lab.paperAvailable = config.showPaper;
      lab.rulerAvailable = config.showRuler;
    }
    const taskText = document.getElementById("task-text");
    if(taskText && config.realObjectLabel){
      taskText.textContent = `拖动${config.realObjectLabel}，观察镜中像的位置变化。`;
    }
    const hint = document.querySelector(".mode-hint");
    if(hint && config.realObjectLabel){
      hint.textContent = `学生可以拖动${config.realObjectLabel}。AI 导师会参考科学思维训练路线，并根据当前阶段逐步显示证据辅助工具。`;
    }
    return config;
  }

  function objectAlpha(alpha){
    if(typeof alpha === "number") drawingContext.globalAlpha = alpha;
  }

  function drawCandleShape(label, options={}){
    const {isImage=false, isProbe=false, alpha=1} = options;
    push();
    objectAlpha(alpha);
    noStroke();
    // subtle glow around flame
    fill(isImage ? "rgba(74,222,128,0.22)" : "rgba(251,191,36,0.22)");
    ellipse(0,-68,44,44);

    // candle body
    stroke(isProbe ? "#ca8a04" : (isImage ? "#86efac" : "#e2e8f0"));
    strokeWeight(2);
    fill(isProbe ? "#fde68a" : (isImage ? "rgba(187,247,208,0.65)" : "#fff7ed"));
    rect(-15,-36,30,72,8);

    // top wax ellipse
    noStroke();
    fill(isProbe ? "#fef3c7" : (isImage ? "rgba(220,252,231,0.75)" : "#ffedd5"));
    ellipse(0,-36,30,9);

    // wax drip
    fill(isImage ? "rgba(187,247,208,0.55)" : "#fed7aa");
    rect(6,-30,6,18,4);

    // wick
    stroke(isImage ? "rgba(226,232,240,0.7)" : "#1f2937");
    strokeWeight(2);
    line(0,-41,0,-52);

    // flame
    noStroke();
    fill(isImage ? "rgba(74,222,128,0.72)" : "#f97316");
    ellipse(0,-64,18,28);
    fill(isImage ? "rgba(187,247,208,0.86)" : "#fde047");
    ellipse(0,-62,9,17);

    // base shadow
    noStroke();
    fill(isImage ? "rgba(187,247,208,0.25)" : "rgba(15,23,42,0.28)");
    ellipse(0,39,42,10);

    drawingContext.globalAlpha = 1;
    fill(isImage ? "rgba(187,247,208,0.92)" : "#e2e8f0");
    noStroke();
    textAlign(CENTER,CENTER);
    textSize(12);
    text(label,0,66);
    pop();
  }

  function drawDefaultLabObject(label, options={}){
    const {isImage=false, isProbe=false, alpha=1} = options;
    push();
    objectAlpha(alpha);
    noStroke();
    fill(isProbe ? "#facc15" : (isImage ? "rgba(74,222,128,0.45)" : "#f87171"));
    rect(-14,-34,28,70,11);
    fill(isProbe ? "#fde68a" : (isImage ? "rgba(187,247,208,0.65)" : "#fecaca"));
    ellipse(0,-49,26,30);
    drawingContext.globalAlpha = 1;
    fill(isImage ? "rgba(187,247,208,0.95)" : "#e2e8f0");
    textAlign(CENTER,CENTER);
    textSize(12);
    text(label,0,66);
    pop();
  }

  function drawMaterialSupports(){
    if(!window.labEnvironmentConfig) refreshLabEnvironmentFromConcept();
    const cfg = window.labEnvironmentConfig || {};
    if(cfg.showPaper){
      push();
      const px = lab.mirrorX - 72;
      const py = lab.tableY - 128;
      stroke("#cbd5e1");strokeWeight(2);fill("rgba(248,250,252,0.86)");
      rect(px,py,42,76,4);
      noStroke();fill("#334155");textAlign(CENTER,CENTER);textSize(11);text("白纸",px+21,py+90);
      pop();
    }
    if(cfg.showRuler){
      push();
      const y = lab.tableY + 38;
      stroke("#fde68a");strokeWeight(3);line(lab.mirrorX-260,y,lab.mirrorX+260,y);
      strokeWeight(1);textAlign(CENTER,CENTER);textSize(10);fill("#fde68a");
      for(let x=lab.mirrorX-240;x<=lab.mirrorX+240;x+=40){line(x,y-7,x,y+7);}
      noStroke();text("刻度尺",lab.mirrorX,y+20);
      pop();
    }
  }

  // Override p5 drawing functions that the original lab uses.
  const oldDrawTable = typeof drawTable === "function" ? drawTable : null;
  drawTable = function(){
    if(oldDrawTable) oldDrawTable();
    drawMaterialSupports();
  };

  drawObject = function(){
    if(!window.labEnvironmentConfig) refreshLabEnvironmentFromConcept();
    const cfg = window.labEnvironmentConfig || {};
    push();
    translate(lab.objectX, lab.objectY);
    if(cfg.realObjectType === "candle") drawCandleShape(cfg.realObjectLabel || "蜡烛");
    else drawDefaultLabObject(cfg.realObjectLabel || "真实物体");
    pop();
  };

  drawImage = function(x,y){
    if(!window.labEnvironmentConfig) refreshLabEnvironmentFromConcept();
    const cfg = window.labEnvironmentConfig || {};
    push();
    translate(x,y);
    scale(-1,1);
    if(cfg.realObjectType === "candle") drawCandleShape(`${cfg.realObjectLabel || "蜡烛"}的像`, {isImage:true, alpha:0.72});
    else drawDefaultLabObject("镜中像", {isImage:true, alpha:0.72});
    pop();
  };

  drawProbeObject = function(x,y){
    if(!window.labEnvironmentConfig) refreshLabEnvironmentFromConcept();
    const cfg = window.labEnvironmentConfig || {};
    push();
    translate(x+8,y);
    if(cfg.realObjectType === "candle") drawCandleShape("验证蜡烛", {isProbe:true, alpha:0.78});
    else drawDefaultLabObject("验证物体", {isProbe:true, alpha:0.78});
    pop();
  };

  // Enrich lab state so the backend tutor knows what object the learner is manipulating.
  const oldGetLabState = typeof getLabState === "function" ? getLabState : null;
  if(oldGetLabState){
    getLabState = function(){
      const state = oldGetLabState();
      const cfg = window.labEnvironmentConfig || refreshLabEnvironmentFromConcept();
      return {
        ...state,
        realObjectType: cfg.realObjectType,
        realObjectLabel: cfg.realObjectLabel,
        materialSupports: {
          showPaper: !!cfg.showPaper,
          showRuler: !!cfg.showRuler
        },
        materialsText: cfg.materialsText || ""
      };
    };
  }

  function tutorPayloadBase(studentMessage, history){
    window.inquiryRoadmap = typeof labGetSavedRoute === "function" ? labGetSavedRoute() : (window.inquiryRoadmap || []);
    const cfg = refreshLabEnvironmentFromConcept();
    return {
      sessionId: SESSION_ID,
      studentMessage,
      labState: getLabState(),
      dialogueHistory: history || [],
      roadmap: window.inquiryRoadmap,
      currentStageIndex: window.currentStageIndex || 0,
      conceptStrategy: cfg.conceptStrategy || getSavedConceptStrategy(),
      confirmedConceptStrategy: cfg.conceptStrategy || getSavedConceptStrategy(),
      labEnvironmentConfig: cfg,
      routeMeta: safeJson(localStorage.getItem("routeMeta"), {}),
      debugTutorState: true
    };
  }

  // Final override: tutor calls now receive concept strategy + material config.
  requestOpeningTutorMessage = async function(){
    window.inquiryRoadmap = typeof labGetSavedRoute === "function" ? labGetSavedRoute() : (window.inquiryRoadmap || []);
    window.currentStageIndex = 0;
    localStorage.setItem("currentStageIndex","0");
    if(typeof renderRoadmap === "function") renderRoadmap();
    try{
      const response = await fetch(`${API_BASE}/api/tutor`,{
        method:"POST",
        headers:{"Content-Type":"application/json"},
        body:JSON.stringify(tutorPayloadBase("__OPENING__", []))
      });
      const data = await response.json();
      if(data.ok && data.reply){ addTutorMessage(data.reply); applyBackendUpdate(data); }
      else{ const first=window.inquiryRoadmap[0]||{}; addTutorMessage(first.tutorAction||first.starterPrompt||`你先观察一下${(window.labEnvironmentConfig||{}).realObjectLabel||"物体"}在镜中的像。`); }
    }catch(e){
      const first=window.inquiryRoadmap[0]||{};
      addTutorMessage(first.tutorAction||first.starterPrompt||`你先观察一下${(window.labEnvironmentConfig||{}).realObjectLabel||"物体"}在镜中的像。`);
    }
  };

  sendStudentMessage = async function(){
    const input=document.getElementById("student-input"), btn=document.getElementById("send-btn"), text=input.value.trim();
    if(!text) return;
    addStudentMessage(text); input.value=""; btn.disabled=true; btn.textContent="思考中...";
    try{
      const response = await fetch(`${API_BASE}/api/tutor`,{
        method:"POST",
        headers:{"Content-Type":"application/json"},
        body:JSON.stringify(tutorPayloadBase(text, dialogueHistory))
      });
      const data = await response.json();
      if(data.ok){ addTutorMessage(data.reply); applyBackendUpdate(data); }
      else if(data.fallback){ addTutorMessage(data.fallback.reply); applyBackendUpdate(data.fallback); }
      else addTutorMessage("我现在有点卡住了。你可以先说说你观察到了什么？");
    }catch(e){
      const label=(window.labEnvironmentConfig||refreshLabEnvironmentFromConcept()).realObjectLabel||"物体";
      addTutorMessage(`我暂时连不上后端。你可以先观察：${label}移动时，镜中的像发生了什么变化？`);
    }finally{ btn.disabled=false; btn.textContent="发送"; }
  };

  window.refreshLabEnvironmentFromConcept = refreshLabEnvironmentFromConcept;
  window.getSavedConceptStrategy = getSavedConceptStrategy;
  window.addEventListener("DOMContentLoaded",()=>{
    refreshLabEnvironmentFromConcept();
    if(typeof renderRoadmap === "function") renderRoadmap();
  });
})();


/* ===== Stage-bound material registry execution ===== */
(function(){
  const LAB_ENV_KEY = "labEnvironmentConfig";
  const CONCEPT_KEY = "coreConceptExternalizationStrategy_v4_llm_generated_only";

  function safeJson(raw, fallback){
    try{return raw ? JSON.parse(raw) : fallback;}catch(e){return fallback;}
  }
  function asArray(v){
    if(Array.isArray(v))return v.map(String).filter(Boolean);
    if(typeof v==="string")return v.split(/[、,，;\n]/).map(x=>x.trim()).filter(Boolean);
    return [];
  }
  function savedMaterialConfig(){
    const cfg=safeJson(localStorage.getItem(LAB_ENV_KEY), {}) || {};
    const strategy=safeJson(localStorage.getItem(CONCEPT_KEY), {}) || {};
    const meta=safeJson(localStorage.getItem("routeMeta"), {}) || {};
    const registry = Array.isArray(cfg.materialRegistry) && cfg.materialRegistry.length
      ? cfg.materialRegistry
      : Array.isArray(strategy.materialRegistry) && strategy.materialRegistry.length
        ? strategy.materialRegistry
        : Array.isArray(meta?.conceptStrategy?.materialRegistry) ? meta.conceptStrategy.materialRegistry : [];
    return {...cfg, materialRegistry:registry, conceptStrategy:meta.conceptStrategy || strategy};
  }
  function currentStage(){
    const route=typeof labGetSavedRoute==="function" ? labGetSavedRoute() : (window.inquiryRoadmap||[]);
    const idx=Math.max(0,Math.min(Number(window.currentStageIndex||localStorage.getItem("currentStageIndex")||0)||0,route.length-1));
    return route[idx] || {};
  }
  function activeMaterialIds(){
    const cfg=savedMaterialConfig();
    const registry=Array.isArray(cfg.materialRegistry)?cfg.materialRegistry:[];
    const stage=currentStage();
    const stageText=[
      stage.title,
      stage.stageName,
      stage.experimentTask,
      stage.studentAction,
      stage.tutorAction,
      stage.pedagogicalMove,
      stage.conflictSource,
      stage.advanceCondition
    ].join(" ");
    const byId=new Map(registry.map(m=>[String(m.id||m.name||""),m]));
    const explicit=new Set(asArray(stage.requiredMaterials).filter(id=>{
      const material=byId.get(String(id));
      return material ? materialRelevantToStage(material,stageText) : false;
    }));
    const sourceTasks=new Set(asArray(stage.sourceTaskIds));
    registry.forEach((m)=>{
      const taskIds=asArray(m.appearsInTaskIds);
      if(taskIds.some(id=>sourceTasks.has(id)) && materialRelevantToStage(m,stageText)) explicit.add(String(m.id));
    });
    return Array.from(explicit);
  }
  function materialRelevantToStage(material,text){
    const kind=materialKind(material);
    if(kind==="paper") return /白纸|纸屏|光屏|承接|接像|接住|不能触碰/.test(text);
    if(kind==="ruler") return /刻度尺|直尺|测量|距离|物距|像距|等距/.test(text);
    if(kind==="symmetry") return /对称|对应|垂直/.test(text);
    if(kind==="ray") return /光路|反射|进入眼睛|视线/.test(text);
    return false;
  }
  function activeMaterials(){
    const cfg=savedMaterialConfig();
    const registry=Array.isArray(cfg.materialRegistry)?cfg.materialRegistry:[];
    const ids=new Set(activeMaterialIds());
    if(registry.length && ids.size){
      return registry.filter(m=>ids.has(String(m.id)));
    }
    const stage=currentStage();
    const fallback=[];
    const stageText=[stage.experimentTask, stage.tutorAction, stage.pedagogicalMove, stage.conflictSource].join(" ");
    const cfgText=[cfg.materialsText, (cfg.materials||[]).join(" ")].join(" ");
    if(/白纸|纸屏|光屏|承接|接像|接住|不能触碰/.test(stageText) && /白纸|纸屏|光屏|纸/.test(cfgText)) fallback.push({id:"material_paper",name:"白纸",interactions:["拖动"]});
    if(/距离|测量|等距|物距|像距|showDistance/.test(stageText) && /刻度尺|直尺|尺/.test(cfgText)) fallback.push({id:"material_ruler",name:"刻度尺",interactions:["拖动","测量"]});
    return fallback;
  }
  function materialKind(material){
    const text=[material.name, material.role, material.affordance, asArray(material.interactions).join(" ")].join(" ");
    if(/白纸|纸屏|光屏|纸/.test(text)) return "paper";
    if(/刻度尺|直尺|尺|测量/.test(text)) return "ruler";
    if(/辅助线|对称/.test(text)) return "symmetry";
    if(/光路|光线/.test(text)) return "ray";
    return "generic";
  }
  function ensureMaterialGeometry(){
    if(!lab.paperX){
      lab.paperX=lab.mirrorX+86;
      lab.paperY=lab.tableY-158;
      lab.paperW=58;
      lab.paperH=92;
    }
    if(!lab.rulerX){
      lab.rulerX=lab.mirrorX-210;
      lab.rulerY=lab.tableY+44;
      lab.rulerW=320;
      lab.rulerH=24;
    }
  }
  function drawStagePaper(material){
    ensureMaterialGeometry();
    push();
    stroke("#cbd5e1");
    strokeWeight(2);
    fill("rgba(248,250,252,0.9)");
    rect(lab.paperX, lab.paperY, lab.paperW, lab.paperH, 5);
    noStroke();
    fill("#334155");
    textAlign(CENTER,CENTER);
    textSize(11);
    text(material.name || "白纸", lab.paperX + lab.paperW/2, lab.paperY + lab.paperH + 15);
    pop();
  }
  function drawStageRuler(material){
    ensureMaterialGeometry();
    push();
    translate(lab.rulerX, lab.rulerY);
    stroke("#92400e");
    strokeWeight(2);
    fill("#fde68a");
    rect(0,0,lab.rulerW,lab.rulerH,4);
    strokeWeight(1);
    for(let x=12;x<lab.rulerW;x+=18){
      line(x,0,x,x%36===0?lab.rulerH:lab.rulerH*.62);
    }
    noStroke();
    fill("#78350f");
    textAlign(CENTER,CENTER);
    textSize(11);
    text(material.name || "刻度尺", lab.rulerW/2, lab.rulerH+15);
    pop();
  }
  function drawStageGeneric(material, index){
    push();
    const x=lab.mirrorX+80;
    const y=lab.tableY-60-index*34;
    stroke("#38bdf8");
    fill("rgba(8,47,73,.88)");
    rect(x,y,116,26,8);
    noStroke();
    fill("#e0f2fe");
    textAlign(CENTER,CENTER);
    textSize(11);
    text(material.name || material.id, x+58, y+13);
    pop();
  }
  function drawStageMaterials(){
    const materials=activeMaterials();
    lab.activeMaterialIds=materials.map(m=>String(m.id||m.name));
    materials.forEach((material,index)=>{
      const kind=materialKind(material);
      if(kind==="paper") drawStagePaper(material);
      else if(kind==="ruler") drawStageRuler(material);
      else if(kind==="symmetry") {}
      else if(kind==="ray") {}
      else drawStageGeneric(material,index);
    });
  }
  function hitPaper(){
    ensureMaterialGeometry();
    return mouseX>=lab.paperX && mouseX<=lab.paperX+lab.paperW && mouseY>=lab.paperY && mouseY<=lab.paperY+lab.paperH;
  }
  function hitRuler(){
    ensureMaterialGeometry();
    return mouseX>=lab.rulerX && mouseX<=lab.rulerX+lab.rulerW && mouseY>=lab.rulerY && mouseY<=lab.rulerY+lab.rulerH;
  }
  const baseHandleDrag = typeof handleDrag==="function" ? handleDrag : null;
  handleDrag = function(){
    const materials=activeMaterials();
    const hasPaper=materials.some(m=>materialKind(m)==="paper");
    const hasRuler=materials.some(m=>materialKind(m)==="ruler");
    ensureMaterialGeometry();
    if(mouseIsPressed && !lab.materialDragging && !lab.dragging){
      if(hasPaper && hitPaper()){
        lab.materialDragging="paper";
        lab.materialDragOffsetX=mouseX-lab.paperX;
        lab.materialDragOffsetY=mouseY-lab.paperY;
      }else if(hasRuler && hitRuler()){
        lab.materialDragging="ruler";
        lab.materialDragOffsetX=mouseX-lab.rulerX;
        lab.materialDragOffsetY=mouseY-lab.rulerY;
      }
    }
    if(mouseIsPressed && lab.materialDragging){
      if(lab.materialDragging==="paper"){
        lab.paperX=constrain(mouseX-lab.materialDragOffsetX,20,width-lab.paperW-20);
        lab.paperY=constrain(mouseY-lab.materialDragOffsetY,40,height-lab.paperH-40);
      }
      if(lab.materialDragging==="ruler"){
        lab.rulerX=constrain(mouseX-lab.materialDragOffsetX,20,width-lab.rulerW-20);
        lab.rulerY=constrain(mouseY-lab.materialDragOffsetY,40,height-lab.rulerH-40);
      }
      return;
    }
    if(!mouseIsPressed && lab.materialDragging){
      addSystemLog(`学生移动了${lab.materialDragging==="paper"?"白纸":"刻度尺"}。`,{showInChat:false});
      lab.materialDragging="";
    }
    if(baseHandleDrag) baseHandleDrag();
  };
  drawTable = function(){
    noStroke();
    fill(87,58,36);
    rect(width*.08,lab.tableY-14,width*.84,24,12);
    fill(58,40,28);
    rect(width*.08,lab.tableY+8,width*.84,24,8);
    drawStageMaterials();
  };
  const previousGetLabState = typeof getLabState==="function" ? getLabState : null;
  if(previousGetLabState){
    getLabState = function(){
      const state=previousGetLabState();
      const cfg=savedMaterialConfig();
      const materials=activeMaterials();
      return {
        ...state,
        activeMaterialIds:materials.map(m=>String(m.id||m.name)),
        activeMaterials:materials.map(m=>({id:m.id,name:m.name,affordance:m.affordance,interactions:m.interactions})),
        materialRegistry:Array.isArray(cfg.materialRegistry)?cfg.materialRegistry:[],
        materialPositions:{
          paper:{x:Math.round(lab.paperX||0),y:Math.round(lab.paperY||0)},
          ruler:{x:Math.round(lab.rulerX||0),y:Math.round(lab.rulerY||0)}
        }
      };
    };
  }
  const previousRenderRoadmap = typeof renderRoadmap==="function" ? renderRoadmap : null;
  renderRoadmap = function(){
    if(previousRenderRoadmap) previousRenderRoadmap();
    const panel=document.getElementById("roadmap-panel");
    const materials=activeMaterials();
    if(panel && materials.length){
      panel.insertAdjacentHTML("beforeend", `<div style="margin-top:10px;padding-top:8px;border-top:1px solid rgba(148,163,184,.18);color:#a7f3d0;font-size:12px;line-height:1.5;"><b>当前器材：</b>${materials.map(m=>esc(m.name||m.id)).join("、")}</div>`);
    }
  };
})();


/* ===== Canonical route/concept package bridge and stage-scoped materials ===== */
(function(){
  const KEYS={
    conceptPackage:"coreConceptPackage_current",
    inquiryRoadmap:"inquiryRoadmap_current",
    teacherText:"inquiryRoadmapTeacherText_current",
    routeMeta:"routeMeta_current",
    labEnvironment:"labEnvironmentConfig_current",
    stage:"currentStageIndex"
  };
  function readJson(key,fallback=null){
    try{ const raw=localStorage.getItem(key); return raw ? JSON.parse(raw) : fallback; }catch{ return fallback; }
  }
  function writeJson(key,value){
    try{ localStorage.setItem(key,JSON.stringify(value)); }catch{}
  }
  function arr(value){
    if(Array.isArray(value)) return value.map(String).map(s=>s.trim()).filter(Boolean);
    if(typeof value==="string") return value.split(/[、,，;\n]/).map(s=>s.trim()).filter(Boolean);
    return [];
  }
  function currentConceptPackage(){
    return readJson(KEYS.conceptPackage,{}) || {};
  }
  function canonicalRoute(){
    const canonical=readJson(KEYS.inquiryRoadmap,null);
    if(Array.isArray(canonical) && canonical.length) return canonical;
    const legacy=readJson("inquiryRoadmap",[]);
    return Array.isArray(legacy) ? legacy : [];
  }
  function syncRoute(){
    const route=canonicalRoute();
    if(route.length){
      writeJson("inquiryRoadmap",route);
      localStorage.setItem("inquiryRoadmapTeacherText",localStorage.getItem(KEYS.teacherText)||localStorage.getItem("inquiryRoadmapTeacherText")||"");
      const meta=readJson(KEYS.routeMeta,null);
      if(meta) writeJson("routeMeta",meta);
      window.inquiryRoadmap=route;
    }
    return route;
  }
  const oldLabGetSavedRoute=window.labGetSavedRoute || (typeof labGetSavedRoute==="function" ? labGetSavedRoute : null);
  window.labGetSavedRoute = labGetSavedRoute = function(){
    const route=syncRoute();
    if(route.length) return route;
    return typeof oldLabGetSavedRoute==="function" ? oldLabGetSavedRoute() : [];
  };
  const oldLabSaveRoute=window.labSaveRoute || (typeof labSaveRoute==="function" ? labSaveRoute : null);
  window.labSaveRoute = labSaveRoute = function(route){
    const clean=Array.isArray(route)?route:[];
    writeJson(KEYS.inquiryRoadmap,clean);
    writeJson("inquiryRoadmap",clean);
    if(typeof oldLabSaveRoute==="function") oldLabSaveRoute(clean);
  };

  function routeStage(){
    const route=labGetSavedRoute();
    const idx=Math.max(0,Math.min(Number(window.currentStageIndex ?? localStorage.getItem(KEYS.stage) ?? 0)||0,Math.max(route.length-1,0)));
    return route[idx] || {};
  }
  function materialRegistry(){
    const pkg=currentConceptPackage();
    const meta=readJson(KEYS.routeMeta,{}) || readJson("routeMeta",{}) || {};
    const env=readJson(KEYS.labEnvironment,{}) || readJson("labEnvironmentConfig",{}) || {};
    return [
      ...(Array.isArray(pkg.materials)?pkg.materials:[]),
      ...(Array.isArray(pkg.materialRegistry)?pkg.materialRegistry:[]),
      ...(Array.isArray(pkg.rawStrategy?.materialRegistry)?pkg.rawStrategy.materialRegistry:[]),
      ...(Array.isArray(meta.conceptPackage?.materials)?meta.conceptPackage.materials:[]),
      ...(Array.isArray(meta.conceptStrategy?.materialRegistry)?meta.conceptStrategy.materialRegistry:[]),
      ...(Array.isArray(env.materialRegistry)?env.materialRegistry:[])
    ].filter((m,i,list)=>{
      const id=String(m?.id||m?.name||"");
      return id && list.findIndex(x=>String(x?.id||x?.name||"")===id)===i;
    });
  }
  function materialKind(material){
    const text=[material?.id,material?.name,material?.type,material?.affordance,arr(material?.interactions).join(" ")].join(" ");
    if(/验证蜡烛|蜡烛乙|替代蜡烛|找像位|接触蜡烛|probe.?candle/i.test(text)) return "probeCandle";
    if(/不同大小|大小不同|换物|替换|新物体|另一个物体|第二个物体|轮廓|等大|放大|缩小|alt.?object/i.test(text)) return "altObject";
    if(/白纸|纸屏|光屏|paper|screen/i.test(text)) return "paper";
    if(/尺|刻度|ruler|scale/i.test(text)) return "ruler";
    if(/对称|辅助线|symmetry/i.test(text)) return "symmetry";
    if(/光路|反射|ray/i.test(text)) return "ray";
    return "generic";
  }
  function isBaseMaterial(material){
    if(["altObject","probeCandle","paper","ruler"].includes(materialKind(material))) return false;
    return /平面镜|镜子|mirror|蜡烛|可移动物体|真实物体|镜前物体|object|candle/i.test(String([material?.id,material?.name,material?.type,material?.role].join(" ")));
  }
  function materialRelevantToStage(material,text){
    const kind=materialKind(material);
    if(kind==="paper") return /白纸|纸屏|光屏|承接|接像|接住|不能触碰/.test(text);
    if(kind==="ruler") return /刻度尺|直尺|测量|距离|物距|像距|等距/.test(text);
    if(kind==="altObject") return /不同大小|大小不同|换物|替换|新物体|另一个物体|第二个物体|轮廓|等大|放大|缩小/.test(text);
    if(kind==="probeCandle") return /验证蜡烛|蜡烛乙|替代蜡烛|找像位|接触蜡烛|重合/.test(text);
    if(kind==="symmetry") return /对称|对应|垂直/.test(text);
    if(kind==="ray") return /光路|反射|进入眼睛|视线/.test(text);
    return false;
  }
  function activeStageMaterials(){
    const stage=routeStage();
    const sourceTasks=new Set(arr(stage.sourceTaskIds));
    const registry=materialRegistry();
    const text=[stage.title,stage.stageName,stage.experimentTask,stage.studentAction,stage.tutorAction,stage.pedagogicalMove,stage.conflictSource,stage.advanceCondition].join(" ");
    const registryById=new Map(registry.map(m=>[String(m.id||m.name||""),m]));
    const explicitIds=new Set(arr(stage.requiredMaterials).filter(id=>{
      const material=registryById.get(String(id));
      return material ? materialRelevantToStage(material,text) : false;
    }));
    const ids=new Set(explicitIds);
    registry.forEach((m)=>{
      const mid=String(m.id||m.name||"");
      const taskIds=arr(m.appearsInTaskIds);
      if(taskIds.some(id=>sourceTasks.has(id)) && materialRelevantToStage(m,text)) ids.add(mid);
    });
    const selected=registry
      .filter(m=>ids.has(String(m.id||m.name||"")))
      .filter(m=>!isBaseMaterial(m));
    const fallback=[];
    if(!selected.length){
      const candidates=[
        [/白纸|光屏|承接|接像|不能触碰/, {id:"material_paper",name:"白纸",interactions:["拖动"]}],
        [/距离|测量|物距|像距|等距/, {id:"material_ruler",name:"刻度尺",interactions:["测量","拖动"]}],
        [/不同大小|大小不同|换物|替换|新物体|另一个物体|第二个物体|轮廓|等大|放大|缩小/, {id:"material_alt_object",name:"不同大小物体",interactions:["拖动","比较"]}],
        [/验证蜡烛|蜡烛乙|替代蜡烛|找像位|接触蜡烛|重合/, {id:"material_probe_candle",name:"验证蜡烛",interactions:["拖动","比较","验证"]}],
        [/对称|对应|垂直/, {id:"material_symmetry",name:"对称辅助线",interactions:["显示辅助线"]}],
        [/反射|光路|进入眼睛|视线/, {id:"material_ray",name:"光路提示",interactions:["显示光路"]}]
      ];
      candidates.forEach(([pattern, material])=>{
        if(pattern.test(text) && fallback.length < 2) fallback.push(material);
      });
    }
    const byId=new Map();
    [...selected,...fallback].forEach((material)=>{
      const id=String(material.id||material.name||"");
      if(id && !byId.has(id)) byId.set(id,material);
    });
    return Array.from(byId.values());
  }
  function ensureGeometry(){
    lab.paperW=lab.paperW||72; lab.paperH=lab.paperH||92;
    lab.paperX=Number.isFinite(lab.paperX)?lab.paperX:(lab.mirrorX+95);
    lab.paperY=Number.isFinite(lab.paperY)?lab.paperY:(lab.tableY-152);
    lab.rulerW=lab.rulerW||320; lab.rulerH=lab.rulerH||30;
    lab.rulerX=Number.isFinite(lab.rulerX)?lab.rulerX:(lab.mirrorX-lab.rulerW/2);
    lab.rulerY=Number.isFinite(lab.rulerY)?lab.rulerY:(lab.tableY+36);
    lab.altObjectX=Number.isFinite(lab.altObjectX)?lab.altObjectX:(lab.mirrorX-150);
    lab.altObjectY=Number.isFinite(lab.altObjectY)?lab.altObjectY:(lab.tableY-86);
    lab.altObjectScale=lab.altObjectScale||1.35;
    lab.probeCandleX=Number.isFinite(lab.probeCandleX)?lab.probeCandleX:(lab.mirrorX+190);
    lab.probeCandleY=Number.isFinite(lab.probeCandleY)?lab.probeCandleY:(lab.tableY-82);
  }
  function drawPaper(){
    ensureGeometry();
    push();
    stroke("#cbd5e1");strokeWeight(2);fill("rgba(248,250,252,.9)");
    rect(lab.paperX,lab.paperY,lab.paperW,lab.paperH,8);
    noStroke();fill("#64748b");textAlign(CENTER,CENTER);textSize(12);text("白纸",lab.paperX+lab.paperW/2,lab.paperY+lab.paperH+16);
    pop();
  }
  function drawRuler(){
    ensureGeometry();
    push();
    stroke("#92400e");strokeWeight(2);fill("#fde68a");
    rect(lab.rulerX,lab.rulerY,lab.rulerW,lab.rulerH,6);
    stroke("#92400e");strokeWeight(2);
    for(let i=16;i<lab.rulerW;i+=24){line(lab.rulerX+i,lab.rulerY,lab.rulerX+i,lab.rulerY+(i%48===16?18:12));}
    noStroke();fill("#e0f2fe");textAlign(CENTER,CENTER);textSize(12);text("刻度尺",lab.rulerX+lab.rulerW/2,lab.rulerY+lab.rulerH+16);
    pop();
  }
  function drawAltObject(){
    ensureGeometry();
    push();
    translate(lab.altObjectX,lab.altObjectY);
    scale(lab.altObjectScale);
    noStroke();
    fill("#fbbf24");
    rect(-13,-30,26,62,10);
    fill("#fb923c");
    ellipse(0,-44,22,28);
    pop();
    noStroke();
    fill("#fde68a");
    textAlign(CENTER,CENTER);
    textSize(12);
    text("不同大小物体",lab.altObjectX,lab.altObjectY+62);
  }
  function drawProbeCandle(){
    ensureGeometry();
    push();
    translate(lab.probeCandleX,lab.probeCandleY);
    noStroke();
    fill("rgba(34,197,94,.28)");
    ellipse(0,-43,44,58);
    fill("rgba(34,197,94,.38)");
    rect(-18,-20,36,68,10);
    stroke("#86efac");
    strokeWeight(2);
    fill("rgba(250,204,21,.72)");
    rect(-13,-30,26,70,10);
    noStroke();
    fill("#fb923c");
    ellipse(0,-48,18,26);
    fill("#e0f2fe");
    textAlign(CENTER,CENTER);
    textSize(12);
    text("验证蜡烛",0,66);
    pop();
  }
  function materialPhysical(material){
    const kind=materialKind(material);
    if(kind==="paper") return {mobility:"movable",draggable:true,blocksLineOfSight:true,canReceiveRealImage:false,canMeasureDistance:false,canGenerateImage:false};
    if(kind==="ruler") return {mobility:"movable",draggable:true,blocksLineOfSight:false,canReceiveRealImage:false,canMeasureDistance:true,canGenerateImage:false,measurementOnly:true};
    if(kind==="altObject") return {mobility:"movable",draggable:true,blocksLineOfSight:true,canReceiveRealImage:false,canMeasureDistance:false,canGenerateImage:true,canActAsObject:true};
    if(kind==="probeCandle") return {mobility:"movable",draggable:true,blocksLineOfSight:true,canReceiveRealImage:false,canMeasureDistance:false,canGenerateImage:true,canActAsObject:true};
    if(["symmetry","ray"].includes(kind)) return {mobility:"overlay",draggable:false,blocksLineOfSight:false,canReceiveRealImage:false,canMeasureDistance:false,canGenerateImage:false,canDisplayOverlay:true};
    return {mobility:"fixed",draggable:false,blocksLineOfSight:false,canReceiveRealImage:false,canMeasureDistance:false,canGenerateImage:false};
  }
  function drawGenericMaterial(material,index){
    const x=lab.mirrorX+110+(index%2)*76;
    const y=lab.tableY-104-Math.floor(index/2)*42;
    push();
    fill("rgba(14,165,233,.18)");stroke("#38bdf8");strokeWeight(2);
    rect(x,y,120,34,10);
    noStroke();fill("#e0f2fe");textAlign(CENTER,CENTER);textSize(12);text(material.name||material.id,x+60,y+17);
    pop();
  }
  function drawStageScopedMaterials(){
    const materials=activeStageMaterials();
    lab.activeMaterialIds=materials.map(m=>String(m.id||m.name));
    materials.forEach((m,index)=>{
      const kind=materialKind(m);
      if(kind==="paper") drawPaper();
      else if(kind==="ruler") drawRuler();
      else if(kind==="altObject") drawAltObject();
      else if(kind==="probeCandle") drawProbeCandle();
      else if(kind==="generic") drawGenericMaterial(m,index);
    });
  }
  // The old lab used showProbeObject to draw a fixed duplicate object.
  // Stage-scoped material rendering now owns paper/probe-candle creation.
  drawProbeObject=function(){};
  const previousDrawTable=typeof drawTable==="function" ? drawTable : null;
  drawTable=function(){
    noStroke();
    fill(87,58,36);
    rect(width*.08,lab.tableY-14,width*.84,24,12);
    fill(58,40,28);
    rect(width*.08,lab.tableY+8,width*.84,24,8);
  };
  const previousHandleDrag=typeof handleDrag==="function" ? handleDrag : null;
  handleDrag=function(){
    const materials=activeStageMaterials();
    const hasPaper=materials.some(m=>materialKind(m)==="paper");
    const hasRuler=materials.some(m=>materialKind(m)==="ruler");
    const hasAltObject=materials.some(m=>materialKind(m)==="altObject");
    const hasProbeCandle=materials.some(m=>materialKind(m)==="probeCandle");
    ensureGeometry();
    if(mouseIsPressed && !lab.materialDragging && !lab.dragging){
      if(hasPaper && mouseX>=lab.paperX && mouseX<=lab.paperX+lab.paperW && mouseY>=lab.paperY && mouseY<=lab.paperY+lab.paperH){
        lab.materialDragging="paper"; lab.materialDragOffsetX=mouseX-lab.paperX; lab.materialDragOffsetY=mouseY-lab.paperY;
      }else if(hasRuler && mouseX>=lab.rulerX && mouseX<=lab.rulerX+lab.rulerW && mouseY>=lab.rulerY && mouseY<=lab.rulerY+lab.rulerH){
        lab.materialDragging="ruler"; lab.materialDragOffsetX=mouseX-lab.rulerX; lab.materialDragOffsetY=mouseY-lab.rulerY;
      }else if(hasAltObject && dist(mouseX,mouseY,lab.altObjectX,lab.altObjectY)<48){
        lab.materialDragging="altObject"; lab.materialDragOffsetX=mouseX-lab.altObjectX; lab.materialDragOffsetY=mouseY-lab.altObjectY;
      }else if(hasProbeCandle && dist(mouseX,mouseY,lab.probeCandleX,lab.probeCandleY)<58){
        lab.materialDragging="probeCandle"; lab.materialDragOffsetX=mouseX-lab.probeCandleX; lab.materialDragOffsetY=mouseY-lab.probeCandleY;
      }
    }
    if(mouseIsPressed && lab.materialDragging){
      if(lab.materialDragging==="paper"){
        lab.paperX=constrain(mouseX-lab.materialDragOffsetX,20,width-lab.paperW-20);
        lab.paperY=constrain(mouseY-lab.materialDragOffsetY,40,height-lab.paperH-40);
      }else if(lab.materialDragging==="ruler"){
        lab.rulerX=constrain(mouseX-lab.materialDragOffsetX,20,width-lab.rulerW-20);
        lab.rulerY=constrain(mouseY-lab.materialDragOffsetY,40,height-lab.rulerH-40);
      }else if(lab.materialDragging==="altObject"){
        lab.altObjectX=constrain(mouseX-lab.materialDragOffsetX,width*.12,lab.mirrorX-70);
        lab.altObjectY=constrain(mouseY-lab.materialDragOffsetY,lab.tableY-235,lab.tableY-54);
      }else if(lab.materialDragging==="probeCandle"){
        lab.probeCandleX=constrain(mouseX-lab.materialDragOffsetX,lab.mirrorX+50,width*.9);
        lab.probeCandleY=constrain(mouseY-lab.materialDragOffsetY,lab.tableY-235,lab.tableY-48);
      }
      return;
    }
    if(!mouseIsPressed && lab.materialDragging){
      const movedName=lab.materialDragging==="paper"?"白纸":lab.materialDragging==="ruler"?"刻度尺":lab.materialDragging==="probeCandle"?"验证蜡烛":"不同大小物体";
      addSystemLog(`学生移动了${movedName}。`,{showInChat:false});
      lab.materialDragging="";
    }
    const over=mouseX>lab.objectX-26&&mouseX<lab.objectX+26&&mouseY>lab.objectY-88&&mouseY<lab.objectY+58;
    if(mouseIsPressed&&over&&!lab.dragging){
      lab.dragging=true;
      lab.dragOffsetX=mouseX-lab.objectX;
      lab.dragOffsetY=mouseY-lab.objectY;
    }
    if(mouseIsPressed&&lab.dragging){
      lab.wasDragging=true;
      lab.objectX=constrain(mouseX-lab.dragOffsetX,width*.12,lab.mirrorX-80);
      lab.objectY=constrain(mouseY-lab.dragOffsetY,lab.tableY-255,lab.tableY-55);
      lab.objectDistance=lab.mirrorX-lab.objectX;
    }
    if(!mouseIsPressed){
      if(lab.dragging&&lab.wasDragging)addSystemLog(`学生移动了物体：物距约 ${Math.round(lab.objectDistance)} px，高度约 ${Math.round(lab.tableY-lab.objectY)} px。`,{showInChat:false});
      lab.dragging=false;
      lab.wasDragging=false;
    }
  };
  function currentStageText(){
    const stage=routeStage();
    return [stage.title,stage.stageName,stage.experimentTask,stage.studentAction,stage.tutorAction,stage.pedagogicalMove,stage.conflictSource,stage.advanceCondition].join(" ");
  }
  function stageHasKind(kind){
    return activeStageMaterials().some(m=>materialKind(m)===kind);
  }
  function rectsOverlap(a,b){
    return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  }
  function materialRect(kind){
    ensureGeometry();
    if(kind==="paper") return {x:lab.paperX,y:lab.paperY,w:lab.paperW,h:lab.paperH};
    if(kind==="ruler") return {x:lab.rulerX,y:lab.rulerY,w:lab.rulerW,h:lab.rulerH};
    if(kind==="altObject") return {x:lab.altObjectX-28,y:lab.altObjectY-80,w:56,h:142};
    if(kind==="probeCandle") return {x:lab.probeCandleX-26,y:lab.probeCandleY-92,w:52,h:158};
    return null;
  }
  function computePhenomenonFeedback(imageX,imageY){
    const materials=activeStageMaterials();
    const hasPaper=materials.some(m=>materialKind(m)==="paper");
    ensureGeometry();
    const paperRect={x:lab.paperX,y:lab.paperY,w:lab.paperW,h:lab.paperH};
    const imageRect={x:imageX-20,y:imageY-62,w:40,h:112};
    const paperCoversImage=!!(hasPaper && rectsOverlap(paperRect,imageRect));
    const materialEffects=[];
    materials.forEach((material)=>{
      const kind=materialKind(material);
      // 只有白纸/光屏类接收面参与“是否接到真实像”的物理反馈。
      // 刻度尺/测距工具只用于 A-B 距离读数，不再被当作遮挡物或接像工具，避免把测距工具误判为接像工具。
      const isReceiverSurface = kind === "paper";
      if(!isReceiverSurface) return;
      const physical=materialPhysical(material);
      const rect=materialRect(kind);
      if(!rect) return;
      const overlapsImage=rectsOverlap(rect,imageRect);
      if(physical.blocksLineOfSight && overlapsImage){
        materialEffects.push({
          materialId:String(material.id||material.name),
          materialName:material.name||material.id,
          kind,
          effect:"blocks_virtual_image_view",
          observedResult:`${material.name||"该器材"}遮住了镜中像所在区域，观察者看不到被遮住的那部分像。`,
          conceptImplication:"遮挡视觉区域不等于承接到真实像。"
        });
      }
      if(physical.canReceiveRealImage===false && overlapsImage){
        materialEffects.push({
          materialId:String(material.id||material.name),
          materialName:material.name||material.id,
          kind,
          effect:"cannot_receive_virtual_image",
          observedResult:`${material.name||"该器材"}表面不会形成平面镜虚像的清晰真实像。`,
          conceptImplication:"平面镜成的是虚像，不能被普通接收面承接。"
        });
      }
    });
    const objectDistance=Math.abs(lab.mirrorX-lab.objectX);
    const imageDistance=Math.abs(imageX-lab.mirrorX);
    return {
      imageModel:{
        type:"virtual_image",
        realReceivable:false,
        relation:"image_and_object_are_symmetric_about_mirror",
        objectDistance:Math.round(objectDistance),
        imageDistance:Math.round(imageDistance),
        distanceRelation:Math.abs(objectDistance-imageDistance)<=2 ? "object_distance_equals_image_distance" : "distance_relation_not_verified"
      },
      imageVisibility:{
        virtualImageVisible:!materialEffects.some(e=>e.effect==="blocks_virtual_image_view"),
        hiddenByMaterialIds:materialEffects.filter(e=>e.effect==="blocks_virtual_image_view").map(e=>e.materialId)
      },
      materialEffects,
      measurements:{
        objectDistance:Math.round(objectDistance),
        imageDistance:Math.round(imageDistance),
        distancesEqual:Math.abs(objectDistance-imageDistance)<=2
      },
      paperTest:{
        active:hasPaper,
        paperRect,
        imageRect,
        paperCoversImage,
        paperReceivesImage:false,
        observedResult:paperCoversImage
          ? "白纸遮住了镜中像所在区域，但纸面上没有形成清晰的像。"
          : "白纸尚未覆盖镜中像所在区域。",
        conceptImplication:paperCoversImage
          ? "平面镜成的是虚像，不能被白纸承接。"
          : "需要把白纸移动到像所在区域，才能检验能否承接像。"
      }
    };
  }
  function drawPhenomenonFeedback(feedback){
    const block=feedback?.materialEffects?.find(e=>e.effect==="blocks_virtual_image_view" && e.kind==="paper");
    if(!block)return;
    const r=feedback?.paperTest?.paperRect;
    if(!r)return;
    push();
    noStroke();
    fill("rgba(15,23,42,.86)");
    rect(r.x-34,r.y-34,r.w+68,28,8);
    fill("#bae6fd");
    textAlign(CENTER,CENTER);
    textSize(12);
    text("白纸没有接到真实像",r.x+r.w/2,r.y-20);
    pop();
  }
  draw=function(){
    drawRoom();
    drawTable();
    const imageX=2*lab.mirrorX-lab.objectX,imageY=lab.objectY;
    const stageText=currentStageText();
    const materials=activeStageMaterials();
    const showSymmetry=materials.some(m=>materialKind(m)==="symmetry") || (lab.showSymmetryLine===true && /对称|对应|垂直/.test(stageText));
    const showDistance=materials.some(m=>materialKind(m)==="ruler") || (lab.showDistance===true && /距离|测量|物距|像距|等距/.test(stageText));
    const showRay=materials.some(m=>materialKind(m)==="ray") || lab.showRay===true;
    const feedback=computePhenomenonFeedback(imageX,imageY);
    if(showRay)drawRays(imageX,imageY);
    if(showSymmetry)drawSymmetry(imageX,imageY);
    if(showDistance)drawDistance(imageX,imageY);
    drawMirror();
    handleDrag();
    drawObject();
    if(feedback.imageVisibility.virtualImageVisible)drawImage(imageX,imageY);
    drawStageScopedMaterials();
    drawPhenomenonFeedback(feedback);
    if(lab.predictionMode)drawPredictionHint();
    updateInfo(imageX);
  };
  const previousGetLabState=typeof getLabState==="function" ? getLabState : null;
  if(previousGetLabState){
    getLabState=function(){
      const state=previousGetLabState();
      const materials=activeStageMaterials();
      const imageX=2*lab.mirrorX-lab.objectX;
      const imageY=lab.objectY;
      const feedback=computePhenomenonFeedback(imageX,imageY);
      return {
        ...state,
        showDistance:stageHasKind("ruler") || (state.showDistance===true && /距离|测量|物距|像距|等距/.test(currentStageText())),
        showRay:stageHasKind("ray") || state.showRay===true,
        showSymmetryLine:stageHasKind("symmetry") || (state.showSymmetryLine===true && /对称|对应|垂直/.test(currentStageText())),
        showProbeObject:false,
        conceptPackage:currentConceptPackage(),
        materialRegistry:materialRegistry(),
        activeMaterialIds:materials.map(m=>String(m.id||m.name)),
        activeMaterials:materials.map(m=>({id:m.id,name:m.name,kind:materialKind(m),physical:materialPhysical(m),affordance:m.affordance,interactions:m.interactions,appearsInTaskIds:m.appearsInTaskIds})),
        materialPositions:{
          paper:{x:Math.round(lab.paperX||0),y:Math.round(lab.paperY||0),width:Math.round(lab.paperW||0),height:Math.round(lab.paperH||0)},
          ruler:{x:Math.round(lab.rulerX||0),y:Math.round(lab.rulerY||0),width:Math.round(lab.rulerW||0),height:Math.round(lab.rulerH||0)},
          altObject:{x:Math.round(lab.altObjectX||0),y:Math.round(lab.altObjectY||0)},
          probeCandle:{x:Math.round(lab.probeCandleX||0),y:Math.round(lab.probeCandleY||0)}
        },
        phenomenonFeedback:feedback,
        platformState:{
          activeMaterialIds:materials.map(m=>String(m.id||m.name)),
          activeMaterials:materials.map(m=>({id:m.id,name:m.name,kind:materialKind(m),physical:materialPhysical(m)})),
          allowedInteractions:materials.flatMap(m=>arr(m.interactions))
        }
      };
    };
  }
  const oldTutorPayloadBase=window.tutorPayloadBase || (typeof tutorPayloadBase==="function" ? tutorPayloadBase : null);
  window.tutorPayloadBase = tutorPayloadBase = function(studentMessage, history){
    const base=typeof oldTutorPayloadBase==="function" ? oldTutorPayloadBase(studentMessage,history) : {
      sessionId:SESSION_ID,
      studentMessage,
      labState:getLabState(),
      dialogueHistory:history||[],
      roadmap:labGetSavedRoute(),
      currentStageIndex:window.currentStageIndex||0
    };
    const pkg=currentConceptPackage();
    const meta=readJson(KEYS.routeMeta,{}) || readJson("routeMeta",{}) || {};
    return {
      ...base,
      roadmap:labGetSavedRoute(),
      currentStageIndex:window.currentStageIndex||0,
      conceptPackage:pkg,
      conceptStrategy:base.conceptStrategy || pkg.rawStrategy || meta.conceptStrategy || null,
      confirmedConceptStrategy:base.confirmedConceptStrategy || pkg.rawStrategy || meta.conceptStrategy || null,
      routeMeta:meta,
      debugTutorState:true
    };
  };
  window.exportDialogueRecord=async function(){
    let backendData={};
    let backendLogs=[];
    try{
      const res=await fetch(`${API_BASE}/api/logs/${SESSION_ID}`,{headers:{"Accept":"application/json"}});
      const text=await res.text();
      try{ backendData=text ? JSON.parse(text) : {}; }catch(parseError){ backendData={ ok:false, raw:text, parseError:String(parseError?.message||parseError) }; }
      backendLogs=Array.isArray(backendData.logs)?backendData.logs:[];
    }catch(fetchError){
      backendData={ ok:false, fetchError:String(fetchError?.message||fetchError) };
      backendLogs=[];
    }
    const safeCall=(fn,fallback)=>{ try{return typeof fn==="function"?fn():fallback;}catch(e){return fallback;} };
    const frontendChat=[...document.querySelectorAll("#chat-list .msg")].map((node,index)=>({
      index,
      role: node.classList.contains("msg-student")?"student":node.classList.contains("msg-tutor")?"tutor":"system",
      content: node.textContent || ""
    }));
    const frontendLog=[...document.querySelectorAll("#dialog-log .log-entry")].map((node,index)=>({index,content:node.textContent||""}));
    const record={
      sessionId:SESSION_ID,
      exportedAt:new Date().toISOString(),
      buildTag:"dialogue-export-stable-v2",
      sessionStatus: window.__labSessionStatus || backendData.sessionStatus || "in_progress",
      experimentReport: window.__latestExperimentReport || backendData.experimentReport || backendData.report || null,
      reportState: backendData.reportState || null,
      dialogueHistory:Array.isArray(window.dialogueHistory)?window.dialogueHistory:dialogueHistory,
      frontendChat,
      frontendLog,
      backendLogs,
      backendFetch: backendData.ok===false ? backendData : { ok: backendData.ok!==false, source:"/api/logs/:sessionId" },
      roadmap:safeCall(typeof labGetSavedRoute!=="undefined"?labGetSavedRoute:null, Array.isArray(window.inquiryRoadmap)?window.inquiryRoadmap:inquiryRoadmap),
      currentStageIndex:Number(window.currentStageIndex ?? currentStageIndex ?? 0),
      labState:safeCall(typeof getLabState!=="undefined"?getLabState:null, null),
      conceptPackage:safeCall(typeof currentConceptPackage!=="undefined"?currentConceptPackage:null, null)
    };
    const blob=new Blob([JSON.stringify(record,null,2)],{type:"application/json;charset=utf-8"});
    const url=URL.createObjectURL(blob);
    const a=document.createElement("a");
    a.href=url;
    a.download=`ai_tutor_dialogue_${SESSION_ID}_${new Date().toISOString().slice(0,19).replaceAll(":","-")}.json`;
    a.style.display="none";
    document.body.appendChild(a);
    a.click();
    setTimeout(()=>{URL.revokeObjectURL(url);a.remove();},800);
    if(typeof addSystemLog==="function") addSystemLog("已导出当前师生对话完整记录。",{showInChat:false});
  };
  function installExportButton(){
    if(document.getElementById("export-dialogue-btn")) return;
    const btn=document.createElement("button");
    btn.id="export-dialogue-btn";
    btn.textContent="导出对话";
    btn.onclick=window.exportDialogueRecord;
    document.querySelector(".top-actions")?.appendChild(btn);
  }
  function runExportPatchReady(){
    if(typeof syncRoute==="function") syncRoute();
    installExportButton();
    if(typeof renderRoadmap==="function") renderRoadmap();
  }
  if(document.readyState==="loading") document.addEventListener("DOMContentLoaded",runExportPatchReady);
  else runExportPatchReady();
})();


/* ===== LangGraph-ready session completion + report UI patch ===== */
(function(){
  window.__labSessionStatus = window.__labSessionStatus || "in_progress";

  function lgSafeJson(raw, fallback=null){
    try{return raw ? JSON.parse(raw) : fallback;}catch(e){return fallback;}
  }

  function lgEsc(v){
    return String(v ?? "")
      .replaceAll("&","&amp;")
      .replaceAll("<","&lt;")
      .replaceAll(">","&gt;")
      .replaceAll('"',"&quot;")
      .replaceAll("'","&#39;");
  }

  function listHtml(items){
    const arr = Array.isArray(items) ? items.filter(Boolean) : [];
    if(!arr.length) return '<div style="color:#94a3b8;line-height:1.7;">暂无记录</div>';
    return '<ul style="margin:8px 0 0 18px;padding:0;line-height:1.75;">'+arr.map(x=>`<li>${lgEsc(x)}</li>`).join('')+'</ul>';
  }


  function reportArrayMarkdown(title, items){
    const arr = Array.isArray(items) ? items.filter(Boolean) : [];
    if(!arr.length) return `## ${title}\n暂无记录\n`;
    return `## ${title}\n` + arr.map(x => `- ${String(x)}`).join("\n") + "\n";
  }

  window.exportExperimentReport = function(){
    const report = window.__latestExperimentReport;
    if(!report || typeof report !== "object"){
      alert("当前还没有可导出的实验报告。请先完成实验，等待报告面板出现。");
      return;
    }
    const md = [
      `# ${report.experimentTitle || "虚拟实验报告"}`,
      `\n导出时间：${new Date().toLocaleString()}\n`,
      `## 学习目标\n${report.learningGoal || ""}\n`,
      reportArrayMarkdown("完成的实验任务", report.completedTasks),
      reportArrayMarkdown("观察证据", report.observedEvidence),
      reportArrayMarkdown("学生结论", report.studentConclusions),
      reportArrayMarkdown("核心概念", report.coreConceptsLearned),
      `## 最终解释\n${report.finalExplanation || ""}\n`,
      `## 导师反馈\n${report.teacherFeedback || ""}\n`,
      reportArrayMarkdown("仍需澄清的问题", report.remainingConfusions)
    ].join("\n");
    const blob = new Blob([md], {type:"text/markdown;charset=utf-8"});
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `experiment_report_${SESSION_ID}.md`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  window.renderExperimentReport = function(report){
    if(!report || typeof report !== "object") return;
    let panel = document.getElementById("experiment-report-panel");
    if(!panel){
      panel = document.createElement("div");
      panel.id = "experiment-report-panel";
      panel.className = "panel";
      panel.style.maxHeight = "42vh";
      panel.style.overflow = "auto";
      panel.style.borderTop = "1px solid var(--line)";
      const side = document.querySelector(".side");
      const inputRow = document.querySelector(".input-row");
      if(side && inputRow) side.insertBefore(panel, inputRow);
      else document.body.appendChild(panel);
    }
    panel.innerHTML = `
      <h2>实验报告</h2>
      <p style="color:#e0f2fe;font-weight:800;margin-top:8px;">${lgEsc(report.experimentTitle || "虚拟实验报告")}</p>
      <div style="font-size:12px;color:#cbd5e1;line-height:1.7;margin-top:8px;"><b>学习目标：</b>${lgEsc(report.learningGoal || "")}</div>
      <div style="margin-top:10px;font-size:12px;color:#cbd5e1;"><b>完成的实验任务</b>${listHtml(report.completedTasks)}</div>
      <div style="margin-top:10px;font-size:12px;color:#cbd5e1;"><b>观察证据</b>${listHtml(report.observedEvidence)}</div>
      <div style="margin-top:10px;font-size:12px;color:#cbd5e1;"><b>学生结论</b>${listHtml(report.studentConclusions)}</div>
      <div style="margin-top:10px;font-size:12px;color:#cbd5e1;"><b>核心概念</b>${listHtml(report.coreConceptsLearned)}</div>
      <div style="margin-top:10px;font-size:12px;color:#cbd5e1;line-height:1.7;"><b>最终解释：</b>${lgEsc(report.finalExplanation || "")}</div>
      <div style="margin-top:10px;font-size:12px;color:#cbd5e1;line-height:1.7;"><b>导师反馈：</b>${lgEsc(report.teacherFeedback || "")}</div>
      <div style="margin-top:12px;display:flex;gap:8px;flex-wrap:wrap;">
        <button class="secondary" onclick="exportExperimentReport && exportExperimentReport()">导出实验报告</button>
        <button class="secondary" onclick="window.exportDialogueRecord && window.exportDialogueRecord()">导出完整记录</button>
        <button class="secondary" onclick="localStorage.setItem('currentStageIndex','0');location.reload();">重新开始</button>
      </div>
    `;
  };

  function setCompletedInputMode(){
    const input=document.getElementById("student-input");
    const btn=document.getElementById("send-btn");
    if(input){ input.placeholder="实验已完成，可以查看实验报告或重新开始。"; input.disabled=true; }
    if(btn){ btn.disabled=true; btn.textContent="已完成"; }
  }

  const prevApplyBackendUpdate = typeof applyBackendUpdate === "function" ? applyBackendUpdate : null;
  applyBackendUpdate = function(data){
    if(prevApplyBackendUpdate) prevApplyBackendUpdate(data);
    if(data && data.sessionStatus){ window.__labSessionStatus = data.sessionStatus; }
    if(data && data.experimentReport){
      window.__latestExperimentReport = data.experimentReport;
      renderExperimentReport(data.experimentReport);
    }
    if(data && data.sessionStatus === "completed"){
      addSystemLog && addSystemLog("实验已完成，系统已生成实验报告。", {showInChat:false});
      setCompletedInputMode();
    }
  };

  function lgRoute(){
    if(typeof labGetSavedRoute === "function") return labGetSavedRoute();
    return window.inquiryRoadmap || inquiryRoadmap || [];
  }

  function lgConceptPackage(){
    if(typeof currentConceptPackage === "function") return currentConceptPackage();
    return lgSafeJson(localStorage.getItem("coreConceptPackage_current"), null);
  }

  function lgConceptStrategy(){
    if(typeof getSavedConceptStrategy === "function") return getSavedConceptStrategy();
    return lgSafeJson(localStorage.getItem("coreConceptExternalizationStrategy_v4_llm_generated_only"), null);
  }

  function lgPayload(studentMessage, history){
    const route = lgRoute();
    window.inquiryRoadmap = route;
    const pkg = lgConceptPackage();
    const strategy = lgConceptStrategy();
    return {
      sessionId: SESSION_ID,
      sessionStatus: window.__labSessionStatus || "in_progress",
      studentMessage,
      labState: getLabState(),
      dialogueHistory: history || [],
      roadmap: route,
      currentStageIndex: window.currentStageIndex || currentStageIndex || 0,
      conceptPackage: pkg,
      conceptStrategy: strategy || (pkg && pkg.rawStrategy) || null,
      confirmedConceptStrategy: strategy || (pkg && pkg.rawStrategy) || null,
      routeMeta: lgSafeJson(localStorage.getItem("routeMeta"), {}),
      debugTutorState: true
    };
  }

  requestOpeningTutorMessage = async function(){
    window.__labSessionStatus = "in_progress";
    window.inquiryRoadmap = lgRoute();
    window.currentStageIndex = 0;
    localStorage.setItem("currentStageIndex", "0");
    if(typeof renderRoadmap === "function") renderRoadmap();
    try{
      const response = await fetch(`${API_BASE}/api/tutor`,{
        method:"POST",
        headers:{"Content-Type":"application/json"},
        body:JSON.stringify(lgPayload("__OPENING__", []))
      });
      const data = await response.json();
      if(data.ok && data.reply){ addTutorMessage(data.reply); applyBackendUpdate(data); }
      else{ const first=(window.inquiryRoadmap||[])[0]||{}; addTutorMessage(first.tutorAction||first.starterPrompt||"你先观察一下镜中的像。"); }
    }catch(e){
      const first=(window.inquiryRoadmap||[])[0]||{};
      addTutorMessage(first.tutorAction||first.starterPrompt||"你先观察一下镜中的像。");
    }
  };

  sendStudentMessage = async function(){
    if(window.__labSessionStatus === "completed"){
      addTutorMessage("本次实验已经完成。你可以查看实验报告，或点击重新开始。 ");
      if(window.__latestExperimentReport) renderExperimentReport(window.__latestExperimentReport);
      return;
    }
    const input=document.getElementById("student-input"), btn=document.getElementById("send-btn"), text=input.value.trim();
    if(!text) return;
    addStudentMessage(text); input.value=""; btn.disabled=true; btn.textContent="思考中...";
    try{
      const response = await fetch(`${API_BASE}/api/tutor`,{
        method:"POST",
        headers:{"Content-Type":"application/json"},
        body:JSON.stringify(lgPayload(text, dialogueHistory))
      });
      const data = await response.json();
      if(data.ok){ addTutorMessage(data.reply); applyBackendUpdate(data); }
      else if(data.fallback){ addTutorMessage(data.fallback.reply); applyBackendUpdate(data.fallback); }
      else addTutorMessage("我现在有点卡住了。你可以先说说你观察到了什么？");
    }catch(e){
      console.error(e);
      addTutorMessage("我暂时连不上后端。请确认后端已经运行在 http://localhost:3000。");
    }finally{
      if(window.__labSessionStatus !== "completed"){
        btn.disabled=false; btn.textContent="发送";
      }
    }
  };
})();


/* ===== Capability-level AI tutor support: evidence operations + reportState export ===== */
(function(){
  function ensureCapabilityLabState(){
    // `lab` is declared with `let` in the original script, so it is not automatically
    // attached to `window`.  The capability patch must use the lexical `lab` object
    // and then expose an alias for helper checks. Otherwise getLabState() throws
    // before fetch(), which looks like "backend disconnected" in the chat UI.
    if(typeof lab === "undefined" || !lab) return null;
    if(!window.lab) window.lab = lab;
    if(!lab.ruler){
      const baseY = (lab.tableY || 520) + 74;
      lab.ruler = {
        x1: Math.round((lab.objectX || 120)),
        x2: Math.round((lab.mirrorX || 420)),
        y: Math.round(baseY),
        dragging:false,
        dragPart:null,
        dragStartX:0,
        dragStartY:0,
        startX1:0,
        startX2:0,
        startY:0,
        measuringTarget:null
      };
    }
    if(!lab.measurementRecords){
      lab.measurementRecords = {
        trials:[],
        first:{objectDistance:null,imageDistance:null,objectRulerAligned:false,imageRulerAligned:false},
        second:{objectDistance:null,imageDistance:null,objectRulerAligned:false,imageRulerAligned:false}
      };
    }
    if(!lab.measurementStep) lab.measurementStep = "idle";
    if(typeof lab.measurementMode !== "boolean") lab.measurementMode = false;
    if(typeof lab.showRuler !== "boolean") lab.showRuler = false;
    return lab;
  }

  function currentImageX(){ return 2*lab.mirrorX-lab.objectX; }
  function near(a,b,t=24){ return Math.abs(Number(a)-Number(b))<=t; }
  function unorderedAligned(a,b,x,y,t=26){ return (near(a,x,t)&&near(b,y,t)) || (near(a,y,t)&&near(b,x,t)); }

  function updateCapabilityRulerTarget(){
    ensureCapabilityLabState();
    const r=lab.ruler;
    const imageX=currentImageX();
    const objectAligned=unorderedAligned(r.x1,r.x2,lab.objectX,lab.mirrorX,28);
    const imageAligned=unorderedAligned(r.x1,r.x2,lab.mirrorX,imageX,28);
    if(objectAligned) r.measuringTarget="object_distance";
    else if(imageAligned) r.measuringTarget="image_distance";
    else r.measuringTarget=null;
    return r.measuringTarget;
  }

  function resetRulerToObjectDistance(){
    ensureCapabilityLabState();
    lab.ruler.x1 = Math.round(lab.objectX);
    lab.ruler.x2 = Math.round(lab.mirrorX);
    lab.ruler.y = Math.round(Math.min(height-128, Math.max(lab.tableY+72, lab.objectY+108)));
    updateCapabilityRulerTarget();
  }

  function startMeasurementModeIfNeeded(reason=""){
    ensureCapabilityLabState();
    lab.measurementMode=true;
    lab.showRuler=true;
    lab.showDistance=false; // avoid turning measurement into passive number reading
    if(!lab.measurementStep || lab.measurementStep==="idle"){
      lab.measurementStep="waiting_first_object";
      resetRulerToObjectDistance();
    }
    renderMeasurementToolbar();
    if(reason && typeof addSystemLog==="function") addSystemLog(reason,{showInChat:false});
  }

  function measurementStepText(step){
    const map={
      idle:"尚未开始测量。",
      waiting_first_object:"第 1 组：读取距离数字端点，对准真实物体和镜面，然后记录物距。",
      waiting_first_image:"第 1 组：读取距离数字端点，对准镜面和镜中像，然后记录像距。",
      waiting_second_object:"请先把真实物体拖到另一个位置，再记录第 2 组物距。",
      waiting_second_image:"第 2 组：读取距离数字端点，对准镜面和镜中像，然后记录像距。",
      comparison_ready:"两组物距和像距已经记录。请比较数据并用自己的话说明规律。"
    };
    return map[step]||map.idle;
  }

  function installMeasurementToolbar(){
    if(document.getElementById("measurement-toolbar")) return;
    const box=document.createElement("div");
    box.id="measurement-toolbar";
    box.className="measurement-toolbar";
    document.querySelector(".lab")?.appendChild(box);
    renderMeasurementToolbar();
  }

  function renderMeasurementToolbar(){
    const box=document.getElementById("measurement-toolbar");
    ensureCapabilityLabState();
    if(!box || !window.lab) return;
    const visible=lab.measurementMode || lab.showRuler;
    box.style.display=visible?"block":"none";
    const records=lab.measurementRecords || {trials:[]};
    const trials=Array.isArray(records.trials)?records.trials:[];
    const target=updateCapabilityRulerTarget();
    const targetText=target==="object_distance"?"已对准：物距区间":target==="image_distance"?"已对准：像距区间":"尚未对准可记录区间";
    box.innerHTML=`
      <div><b>证据获取：距离读数测量</b></div>
      <div>${esc(measurementStepText(lab.measurementStep))}</div>
      <div style="margin-top:5px;color:${target?"#86efac":"#fbbf24"};">${esc(targetText)}</div>
      <div style="margin-top:5px;color:#cbd5e1;">已完成记录：${trials.length}/2 组</div>
      <div class="measurement-actions">
        <button type="button" onclick="recordMeasurementCapability()">读取当前工具读数</button>
        <button type="button" onclick="resetRulerToMeasurementTargetCapability()">自动放到当前目标附近</button>
      </div>`;
  }

  window.resetRulerToMeasurementTargetCapability=function(){
    ensureCapabilityLabState();
    const step=lab.measurementStep||"waiting_first_object";
    const imageX=currentImageX();
    if(step.includes("image")){
      lab.ruler.x1=Math.round(lab.mirrorX);
      lab.ruler.x2=Math.round(imageX);
    }else{
      lab.ruler.x1=Math.round(lab.objectX);
      lab.ruler.x2=Math.round(lab.mirrorX);
    }
    lab.ruler.y=Math.round(Math.min(height-128, Math.max(lab.tableY+72, lab.objectY+108)));
    updateCapabilityRulerTarget();
    renderMeasurementToolbar();
  };

  function saveTrialIfComplete(trialKey){
    const r=lab.measurementRecords;
    const src=r[trialKey];
    if(!src) return;
    if(Number.isFinite(Number(src.objectDistance)) && Number.isFinite(Number(src.imageDistance)) && src.objectRulerAligned && src.imageRulerAligned){
      const idx=trialKey==="first"?0:1;
      const trial={
        trialId:trialKey,
        objectDistance:Number(src.objectDistance),
        imageDistance:Number(src.imageDistance),
        objectX:Number(src.objectX),
        imageX:Number(src.imageX),
        mirrorX:Number(src.mirrorX),
        rulerAligned:true,
        recordedAt:new Date().toISOString()
      };
      r.trials[idx]=trial;
      r.trials=r.trials.filter(Boolean);
    }
  }

  window.recordMeasurementCapability=function(){
    ensureCapabilityLabState();
    const target=updateCapabilityRulerTarget();
    const step=lab.measurementStep||"idle";
    if(!lab.measurementMode) startMeasurementModeIfNeeded("已进入刻度尺测量模式。");
    if(!target){
      alert("请先读取距离数字，让两个端点对准要测量的区间。端点需要分别靠近物体/镜面，或镜面/像。 ");
      return;
    }
    const measured=Math.round(Math.abs(lab.ruler.x2-lab.ruler.x1));
    const imageX=currentImageX();
    function log(msg){ if(typeof addSystemLog==="function") addSystemLog(msg,{showInChat:false}); }
    if(step==="waiting_first_object" && target==="object_distance"){
      lab.measurementRecords.first.objectDistance=measured;
      lab.measurementRecords.first.objectX=Math.round(lab.objectX);
      lab.measurementRecords.first.mirrorX=Math.round(lab.mirrorX);
      lab.measurementRecords.first.objectRulerAligned=true;
      lab.measurementStep="waiting_first_image";
      log(`已记录第 1 组物距：${measured}px。`);
    }else if(step==="waiting_first_image" && target==="image_distance"){
      lab.measurementRecords.first.imageDistance=measured;
      lab.measurementRecords.first.imageX=Math.round(imageX);
      lab.measurementRecords.first.mirrorX=Math.round(lab.mirrorX);
      lab.measurementRecords.first.imageRulerAligned=true;
      saveTrialIfComplete("first");
      lab.measurementStep="waiting_second_object";
      log(`已记录第 1 组像距：${measured}px。请把真实物体拖到另一个位置，再测第 2 组。`);
    }else if(step==="waiting_second_object" && target==="object_distance"){
      const firstX=Number(lab.measurementRecords.first.objectX);
      if(Number.isFinite(firstX) && Math.abs(firstX-lab.objectX)<8){
        alert("第二组测量前，请先把真实物体拖到另一个位置。这样得到的证据才不是重复读数。 ");
        return;
      }
      lab.measurementRecords.second.objectDistance=measured;
      lab.measurementRecords.second.objectX=Math.round(lab.objectX);
      lab.measurementRecords.second.mirrorX=Math.round(lab.mirrorX);
      lab.measurementRecords.second.objectRulerAligned=true;
      lab.measurementStep="waiting_second_image";
      log(`已记录第 2 组物距：${measured}px。`);
    }else if(step==="waiting_second_image" && target==="image_distance"){
      lab.measurementRecords.second.imageDistance=measured;
      lab.measurementRecords.second.imageX=Math.round(imageX);
      lab.measurementRecords.second.mirrorX=Math.round(lab.mirrorX);
      lab.measurementRecords.second.imageRulerAligned=true;
      saveTrialIfComplete("second");
      lab.measurementStep="comparison_ready";
      log(`已记录第 2 组像距：${measured}px。两组测量完成，请比较物距和像距。`);
    }else{
      alert("当前记录目标和测量步骤不匹配。请按照提示先测物距或像距。 ");
      return;
    }
    window.resetRulerToMeasurementTargetCapability();
    renderMeasurementToolbar();
  };

  function drawCapabilityRuler(){
    ensureCapabilityLabState();
    if(!window.lab) return;
    if(!lab.measurementMode && !lab.showRuler) return;
    const r=lab.ruler;
    const target=updateCapabilityRulerTarget();
    push();
    strokeWeight(4);
    stroke(target?"#22c55e":"#facc15");
    line(r.x1,r.y,r.x2,r.y);
    strokeWeight(2);
    for(let i=0;i<=10;i++){
      const x=r.x1+(r.x2-r.x1)*i/10;
      line(x,r.y-9,x,r.y+9);
    }
    noStroke();
    fill(target?"#bbf7d0":"#fde68a");
    ellipse(r.x1,r.y,16,16);
    ellipse(r.x2,r.y,16,16);
    fill("#020617");
    textAlign(CENTER,CENTER);
    textSize(11);
    text("1",r.x1,r.y);
    text("2",r.x2,r.y);
    fill("#e0f2fe");
    textSize(12);
    const label=target==="object_distance"?"测量物距":target==="image_distance"?"测量像距":"拖动端点对准测量区间";
    text(`${label}：${Math.round(Math.abs(r.x2-r.x1))} px`,(r.x1+r.x2)/2,r.y-28);
    pop();
  }

  const prevDraw=typeof draw==="function"?draw:null;
  draw=function(){
    closeMeasurementIfStageDisallows();
    if(prevDraw) prevDraw();
    drawCapabilityRuler();
    renderMeasurementToolbar();
  };

  function hitRulerPart(mx,my){
    ensureCapabilityLabState();
    const r=lab.ruler;
    if(Math.hypot(mx-r.x1,my-r.y)<=18) return "x1";
    if(Math.hypot(mx-r.x2,my-r.y)<=18) return "x2";
    const minX=Math.min(r.x1,r.x2), maxX=Math.max(r.x1,r.x2);
    if(mx>=minX && mx<=maxX && Math.abs(my-r.y)<=18) return "body";
    return null;
  }

  const prevMousePressed=typeof mousePressed==="function"?mousePressed:null;
  mousePressed=function(){
    ensureCapabilityLabState();
    if(lab.measurementMode || lab.showRuler){
      const part=hitRulerPart(mouseX,mouseY);
      if(part){
        lab.ruler.dragging=true;
        lab.ruler.dragPart=part;
        lab.ruler.dragStartX=mouseX;
        lab.ruler.dragStartY=mouseY;
        lab.ruler.startX1=lab.ruler.x1;
        lab.ruler.startX2=lab.ruler.x2;
        lab.ruler.startY=lab.ruler.y;
        return false;
      }
    }
    return prevMousePressed?prevMousePressed():undefined;
  };

  const prevMouseDragged=typeof mouseDragged==="function"?mouseDragged:null;
  mouseDragged=function(){
    ensureCapabilityLabState();
    const r=lab.ruler;
    if(r.dragging){
      const dx=mouseX-r.dragStartX, dy=mouseY-r.dragStartY;
      if(r.dragPart==="x1"){
        r.x1=constrain(r.startX1+dx,20,width-20);
        r.y=constrain(r.startY+dy,40,height-70);
      }else if(r.dragPart==="x2"){
        r.x2=constrain(r.startX2+dx,20,width-20);
        r.y=constrain(r.startY+dy,40,height-70);
      }else{
        r.x1=constrain(r.startX1+dx,20,width-20);
        r.x2=constrain(r.startX2+dx,20,width-20);
        r.y=constrain(r.startY+dy,40,height-70);
      }
      updateCapabilityRulerTarget();
      renderMeasurementToolbar();
      return false;
    }
    return prevMouseDragged?prevMouseDragged():undefined;
  };

  const prevMouseReleased=typeof mouseReleased==="function"?mouseReleased:null;
  mouseReleased=function(){
    ensureCapabilityLabState();
    if(lab.ruler?.dragging){
      lab.ruler.dragging=false;
      lab.ruler.dragPart=null;
      updateCapabilityRulerTarget();
      renderMeasurementToolbar();
      return false;
    }
    return prevMouseReleased?prevMouseReleased():undefined;
  };

  const prevGetLabState=typeof getLabState==="function"?getLabState:null;
  getLabState=function(){
    const base=prevGetLabState?prevGetLabState():{};
    ensureCapabilityLabState();
    updateCapabilityRulerTarget();
    return {
      ...base,
      measurementMode:Boolean(lab.measurementMode),
      showRuler:Boolean(lab.showRuler),
      measurementStep:lab.measurementStep||"idle",
      measurementRecords:lab.measurementRecords,
      ruler:{
        x1:Math.round(lab.ruler.x1),
        x2:Math.round(lab.ruler.x2),
        y:Math.round(lab.ruler.y),
        measuringTarget:lab.ruler.measuringTarget||null,
        measuredLength:Math.round(Math.abs(lab.ruler.x2-lab.ruler.x1))
      }
    };
  };

  function currentStageForMeasurementCapability(){
    const route = typeof labGetSavedRoute === "function" ? labGetSavedRoute() : (window.inquiryRoadmap || inquiryRoadmap || []);
    const idx = Math.max(0, Math.min(Number(window.currentStageIndex || localStorage.getItem("currentStageIndex") || currentStageIndex || 0) || 0, Math.max(route.length - 1, 0)));
    return route[idx] || {};
  }

  function currentStageAllowsMeasurementCapability(){
    const stage = currentStageForMeasurementCapability();
    const updates = Array.isArray(stage.allowedSceneUpdates) ? stage.allowedSceneUpdates : [];
    const required = Array.isArray(stage.requiredMaterials) ? stage.requiredMaterials : [];
    const stageText = [
      stage.title, stage.stageName, stage.experimentTask, stage.inquiryTask,
      stage.studentAction, stage.tutorAction, stage.thinkingGoal,
      stage.pedagogicalMove, stage.conflictSource, stage.advanceCondition,
      ...(Array.isArray(stage.completionEvidence) ? stage.completionEvidence : [])
    ].filter(Boolean).join(" ");
    const hasUpdateGate = updates.some(k => ["showDistance", "measurementMode", "showRuler"].includes(k));
    const hasMaterialGate = required.some(id => /ruler|刻度|直尺|尺|measure|distance|物距|像距/i.test(String(id)));
    const hasTextGate = /刻度尺|直尺|测量|距离|物距|像距|等距|记录.*读数|比较.*距离/.test(stageText);
    const hasActiveRuler = typeof activeMaterials === "function"
      ? activeMaterials().some(m => /刻度尺|直尺|尺|ruler|测量|物距|像距/i.test([m.id, m.name, m.role, m.affordance].filter(Boolean).join(" ")))
      : false;
    return Boolean(hasUpdateGate || hasMaterialGate || hasTextGate || hasActiveRuler);
  }

  function closeMeasurementIfStageDisallows(){
    ensureCapabilityLabState();
    if((lab.measurementMode || lab.showRuler) && !currentStageAllowsMeasurementCapability()){
      lab.measurementMode = false;
      lab.showRuler = false;
      if(lab.measurementStep && lab.measurementStep !== "comparison_ready") lab.measurementStep = "idle";
      renderMeasurementToolbar();
    }
  }

  const prevApplySceneUpdate=typeof applySceneUpdate==="function"?applySceneUpdate:null;
  applySceneUpdate=function(sceneUpdate){
    const stageAllowsMeasurement = currentStageAllowsMeasurementCapability();
    if(prevApplySceneUpdate) prevApplySceneUpdate(sceneUpdate);
    if(!sceneUpdate || typeof sceneUpdate!=="object") return;
    ensureCapabilityLabState();

    // Stage-gated apparatus rule:
    // showDistance is now interpreted as “start evidence-acquisition measurement” only
    // when the current stage actually requires a ruler/distance-measurement operation.
    // Otherwise the request is ignored so tools do not appear in unrelated stages.
    const wantsMeasurement = sceneUpdate.measurementMode===true || sceneUpdate.showRuler===true || sceneUpdate.showDistance===true;
    if(wantsMeasurement && stageAllowsMeasurement){
      startMeasurementModeIfNeeded("AI 已开启 A/B 距离尺。请拖动 A、B 两端对齐要比较的位置，读取距离后告诉导师。系统不会自动记录数据。");
    }else if(wantsMeasurement && !stageAllowsMeasurement){
      lab.measurementMode=false;
      lab.showRuler=false;
      // prevApplySceneUpdate may have turned on the old passive distance overlay; keep the
      // stage contract strict and turn it back off outside measurement stages.
      lab.showDistance=false;
      renderMeasurementToolbar();
      if(typeof addSystemLog==="function") addSystemLog("当前阶段不需要刻度尺测量，已按阶段器材规则忽略测量工具显示。",{showInChat:false});
    }
    if(sceneUpdate.measurementMode===false || sceneUpdate.showRuler===false || sceneUpdate.showDistance===false){
      lab.measurementMode=false;
      lab.showRuler=false;
      renderMeasurementToolbar();
    }
  };

  function normalizeReportFromResponse(data){
    return data?.reportState?.report || data?.experimentReport || data?.report || window.__latestExperimentReport || null;
  }

  function reportReadyFromResponse(data){
    return Boolean(data?.reportState?.ready || data?.exportReady || data?.finalReportReady || data?.sessionStatus==="completed" || normalizeReportFromResponse(data));
  }

  function htmlList(items){
    const arr=Array.isArray(items)?items.filter(Boolean):[];
    if(!arr.length) return '<p class="muted">暂无记录</p>';
    return `<ul>${arr.map(x=>`<li>${esc(x)}</li>`).join("")}</ul>`;
  }

  function reportToHtml(report){
    return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${esc(report.experimentTitle||"实验报告")}</title>
    <style>body{font-family:"Microsoft YaHei",Arial,sans-serif;line-height:1.75;color:#172033;padding:36px;max-width:920px;margin:auto}h1{border-bottom:3px solid #0284c7;padding-bottom:10px}h2{margin-top:28px;color:#075985}.meta{color:#64748b}.muted{color:#94a3b8}li{margin:6px 0}</style></head><body>
    <h1>${esc(report.experimentTitle||"虚拟实验报告")}</h1>
    <p class="meta">导出时间：${new Date().toLocaleString()}</p>
    <h2>学习目标</h2><p>${esc(report.learningGoal||"")}</p>
    <h2>完成的实验任务</h2>${htmlList(report.completedTasks)}
    <h2>观察到的证据</h2>${htmlList(report.observedEvidence)}
    <h2>学生结论</h2>${htmlList(report.studentConclusions)}
    <h2>掌握的核心概念</h2>${htmlList(report.coreConceptsLearned)}
    <h2>最终解释</h2><p>${esc(report.finalExplanation||"")}</p>
    <h2>仍需澄清的问题</h2>${htmlList(report.remainingConfusions)}
    <h2>导师反馈</h2><p>${esc(report.teacherFeedback||"")}</p>
    </body></html>`;
  }

  window.exportExperimentReport=function(format="html"){
    const report=window.__latestExperimentReport;
    if(!report){ alert("当前还没有可导出的实验报告。请先完成实验。"); return; }
    const isJson=format==="json";
    const content=isJson?JSON.stringify(report,null,2):reportToHtml(report);
    const blob=new Blob([content],{type:isJson?"application/json;charset=utf-8":"text/html;charset=utf-8"});
    const a=document.createElement("a");
    const date=new Date().toISOString().slice(0,10);
    a.href=URL.createObjectURL(blob);
    a.download=isJson?`experiment_report_${SESSION_ID}_${date}.json`:`平面镜成像实验报告_${date}.html`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  window.exportExperimentReportJson=function(){ window.exportExperimentReport("json"); };

  const prevRenderReport=typeof renderExperimentReport==="function"?renderExperimentReport:null;
  renderExperimentReport=function(report){
    window.__latestExperimentReport=report||window.__latestExperimentReport;
    if(prevRenderReport) prevRenderReport(report);
    const panel=document.getElementById("experiment-report-panel");
    if(panel && !document.getElementById("export-report-json-btn")){
      const row=document.createElement("div");
      row.className="report-export-actions";
      row.innerHTML='<button class="secondary" onclick="exportExperimentReport(\'html\')">导出 HTML 报告</button><button id="export-report-json-btn" class="secondary" onclick="exportExperimentReportJson()">导出 JSON 数据</button>';
      panel.appendChild(row);
    }
  };

  const prevApplyBackendUpdate=typeof applyBackendUpdate==="function"?applyBackendUpdate:null;
  applyBackendUpdate=function(data){
    if(prevApplyBackendUpdate) prevApplyBackendUpdate(data);
    if(reportReadyFromResponse(data)){
      const report=normalizeReportFromResponse(data);
      if(report){
        window.__latestExperimentReport=report;
        renderExperimentReport(report);
      }
      window.__labSessionStatus=data?.sessionStatus || "completed";
    }
  };

  document.addEventListener("DOMContentLoaded",()=>{
    ensureCapabilityLabState();
    installMeasurementToolbar();
    const top=document.querySelector(".top-actions");
    if(top && !document.getElementById("export-report-top-btn")){
      const btn=document.createElement("button");
      btn.id="export-report-top-btn";
      btn.textContent="导出报告";
      btn.onclick=()=>window.exportExperimentReport("html");
      top.appendChild(btn);
    }
  });
})();


/* ===== Final completion handoff fix: completed session must close the route UI ===== */
(function(){
  function fcArrayRoute(){
    try{
      if(typeof labGetSavedRoute === "function") return labGetSavedRoute() || [];
    }catch(e){}
    try{
      if(Array.isArray(window.inquiryRoadmap)) return window.inquiryRoadmap;
    }catch(e){}
    try{
      if(typeof inquiryRoadmap !== "undefined" && Array.isArray(inquiryRoadmap)) return inquiryRoadmap;
    }catch(e){}
    return [];
  }

  function fcHasReport(data){
    return Boolean(data && (data.experimentReport || data.report || data.reportState?.report || window.__latestExperimentReport));
  }

  function fcIsCompleted(data){
    if(!data) return window.__labExperimentCompleted === true || window.__labSessionStatus === "completed";
    const progress = data.stageProgress || {};
    return Boolean(
      data.sessionStatus === "completed" ||
      data.reportState?.ready === true ||
      data.finalReportReady === true ||
      data.exportReady === true ||
      progress.sessionStatus === "completed" ||
      progress.experimentCompleted === true ||
      progress.reportGenerated === true ||
      fcHasReport(data)
    );
  }

  function fcReport(data){
    return data?.reportState?.report || data?.experimentReport || data?.report || window.__latestExperimentReport || null;
  }

  window.markExperimentCompleted = function(data = {}){
    const route = fcArrayRoute();
    const completedIndex = route.length;
    window.__labExperimentCompleted = true;
    window.__labSessionStatus = "completed";
    window.__latestExperimentReport = fcReport(data) || window.__latestExperimentReport || null;
    window.currentStageIndex = completedIndex;
    try { currentStageIndex = completedIndex; } catch(e) {}
    try { localStorage.setItem("currentStageIndex", String(completedIndex)); } catch(e) {}

    const input = document.getElementById("student-input");
    const btn = document.getElementById("send-btn");
    if(input){
      input.placeholder = "实验已完成，可以查看实验报告或重新开始。";
      input.disabled = true;
    }
    if(btn){
      btn.disabled = true;
      btn.textContent = "已完成";
    }

    if(window.__latestExperimentReport && typeof renderExperimentReport === "function"){
      renderExperimentReport(window.__latestExperimentReport);
    }

    if(!window.__completionLogged && typeof addSystemLog === "function"){
      window.__completionLogged = true;
      addSystemLog("实验已完成，路线图已收束为完成状态。", {showInChat:false});
    }

    if(typeof renderRoadmap === "function") renderRoadmap();
  };

  const prevRenderRoadmapForCompletion = typeof renderRoadmap === "function" ? renderRoadmap : null;
  renderRoadmap = function(){
    if(!fcIsCompleted()){
      if(prevRenderRoadmapForCompletion) return prevRenderRoadmapForCompletion();
      return;
    }
    const panel = document.getElementById("roadmap-panel");
    if(!panel) return;
    const route = fcArrayRoute();
    panel.innerHTML = `<div style="font-weight:800;color:#e0f2fe;margin-bottom:8px;">科学思维训练路线</div>
      <div style="color:#86efac;margin-bottom:8px;font-size:12px;font-weight:800;">✓ 本次实验已完成，所有阶段已收束。</div>` +
      route.map((s,i)=>{
        const label = (typeof labStageLabel === "function") ? labStageLabel(s,i) : (s.stageName || s.title || `阶段 ${i+1}`);
        const task = (typeof labTask === "function") ? labTask(s) : (s.experimentTask || s.inquiryTask || s.thinkingGoal || "");
        return `<div class="roadmap-item roadmap-done">✓ ${esc(label)}<div style="font-size:12px;color:#94a3b8;margin-top:4px;line-height:1.45;">${esc(task)}</div></div>`;
      }).join("");
  };

  const prevApplyBackendUpdateForCompletion = typeof applyBackendUpdate === "function" ? applyBackendUpdate : null;
  applyBackendUpdate = function(data){
    if(prevApplyBackendUpdateForCompletion) prevApplyBackendUpdateForCompletion(data);
    if(fcIsCompleted(data)){
      window.markExperimentCompleted(data || {});
    }
  };
})();


/* ===== Simple distance-readout measurement tool override =====
   Measurement is now a stage-gated numeric readout tool.
   Students read/compare the numbers in dialogue; the system does not require
   draggable ruler alignment or measurementRecords. */
(function(){
  function smEsc(v){
    return String(v ?? "")
      .replaceAll("&","&amp;")
      .replaceAll("<","&lt;")
      .replaceAll(">","&gt;")
      .replaceAll('"',"&quot;")
      .replaceAll("'","&#39;");
  }
  function imageX(){
    if(!window.lab) return 0;
    return 2 * Number(lab.mirrorX || 0) - Number(lab.objectX || 0);
  }
  function objectDistance(){
    if(!window.lab) return null;
    const d = Number(lab.objectDistance ?? Math.abs(Number(lab.mirrorX||0)-Number(lab.objectX||0)));
    return Number.isFinite(d) ? Math.round(d) : null;
  }
  function imageDistance(){
    if(!window.lab) return null;
    const d = Math.abs(imageX() - Number(lab.mirrorX || 0));
    return Number.isFinite(d) ? Math.round(d) : null;
  }
  function distancesEqual(){
    const od = objectDistance();
    const id = imageDistance();
    return Number.isFinite(od) && Number.isFinite(id) && Math.abs(od-id) <= 1;
  }
  function ensureSimpleMeasurementState(){
    if(!window.lab) return;
    if(typeof lab.measurementMode !== "boolean") lab.measurementMode = false;
    if(typeof lab.showRuler !== "boolean") lab.showRuler = false;
    if(!lab.measurementRecords || typeof lab.measurementRecords !== "object") {
      lab.measurementRecords = { mode:"readout_only", trials:[] };
    }
    lab.measurementRecords.mode = "readout_only";
  }
  function currentStageAllowsSimpleMeasurement(){
    const route = typeof labGetSavedRoute === "function" ? labGetSavedRoute() : (window.inquiryRoadmap || inquiryRoadmap || []);
    const idx = Math.max(0, Math.min(Number(window.currentStageIndex || localStorage.getItem("currentStageIndex") || currentStageIndex || 0) || 0, Math.max(route.length - 1, 0)));
    const stage = route[idx] || {};
    const updates = Array.isArray(stage.allowedSceneUpdates) ? stage.allowedSceneUpdates : [];
    const required = Array.isArray(stage.requiredMaterials) ? stage.requiredMaterials : [];
    const stageText = [
      stage.title, stage.stageName, stage.experimentTask, stage.inquiryTask,
      stage.studentAction, stage.tutorAction, stage.thinkingGoal,
      stage.pedagogicalMove, stage.conflictSource, stage.advanceCondition,
      ...(Array.isArray(stage.completionEvidence) ? stage.completionEvidence : [])
    ].filter(Boolean).join(" ");
    return Boolean(
      updates.some(k => ["showDistance", "measurementMode", "showRuler"].includes(k)) ||
      required.some(id => /ruler|刻度|直尺|尺|measure|distance|物距|像距/i.test(String(id))) ||
      /刻度尺|直尺|测量|距离|物距|像距|等距|读数|比较.*距离/.test(stageText)
    );
  }
  function installSimpleMeasurementPanel(){
    let box = document.getElementById("measurement-toolbar");
    if(!box){
      box = document.createElement("div");
      box.id = "measurement-toolbar";
      box.className = "measurement-toolbar";
      document.querySelector(".lab")?.appendChild(box);
    }
    box.style.pointerEvents = "none";
  }
  window.renderMeasurementToolbar = function(){
    ensureSimpleMeasurementState();
    installSimpleMeasurementPanel();
    const box = document.getElementById("measurement-toolbar");
    if(!box || !window.lab) return;
    const visible = Boolean(lab.measurementMode || lab.showRuler || lab.simpleDistanceReadout);
    box.style.display = visible ? "block" : "none";
    if(!visible){ box.innerHTML = ""; return; }
    const od = objectDistance();
    const id = imageDistance();
    const relation = distancesEqual() ? "当前读数显示：物距 = 像距" : "当前读数显示：物距与像距不同，请重新观察位置";
    box.innerHTML = [
      '<div><b>测量工具：距离读数</b></div>',
      '<div style="margin-top:6px;color:#e0f2fe;">物距：<b>'+smEsc(od ?? "--")+'</b> px</div>',
      '<div style="margin-top:4px;color:#e0f2fe;">像距：<b>'+smEsc(id ?? "--")+'</b> px</div>',
      '<div style="margin-top:6px;color:'+(distancesEqual()?"#86efac":"#fbbf24")+';">'+smEsc(relation)+'</div>',
      '<div style="margin-top:6px;color:#cbd5e1;font-size:12px;line-height:1.5;">请把这两个数字说给 AI 导师，并比较它们的关系。系统不会自动记录。</div>'
    ].join('');
  };
  window.recordMeasurementCapability = function(){
    ensureSimpleMeasurementState();
    lab.measurementMode = true;
    lab.simpleDistanceReadout = true;
    window.renderMeasurementToolbar();
    if(typeof addSystemLog === "function") addSystemLog("当前版本不需要系统记录测量；请直接读取物距和像距数字，并告诉 AI 导师你的比较结论。", {showInChat:false});
  };
  window.resetRulerToMeasurementTargetCapability = function(){
    ensureSimpleMeasurementState();
    lab.measurementMode = true;
    lab.simpleDistanceReadout = true;
    window.renderMeasurementToolbar();
  };
  const prevGetLabStateSimpleMeasurement = typeof getLabState === "function" ? getLabState : null;
  getLabState = function(){
    const base = prevGetLabStateSimpleMeasurement ? prevGetLabStateSimpleMeasurement() : {};
    ensureSimpleMeasurementState();
    const od = objectDistance();
    const id = imageDistance();
    return {
      ...base,
      measurementMode: Boolean(lab.measurementMode || lab.simpleDistanceReadout),
      showRuler: false,
      showDistance: false,
      measurementStep: "readout_only",
      measurementRecords: { mode:"readout_only", trials:[] },
      distanceReadout: { objectDistance: od, imageDistance: id, equal: distancesEqual(), visible: Boolean(lab.measurementMode || lab.simpleDistanceReadout) },
      ruler: { measuringTarget: "distance_readout", measuredLength: od }
    };
  };
  const prevApplySceneUpdateSimpleMeasurement = typeof applySceneUpdate === "function" ? applySceneUpdate : null;
  applySceneUpdate = function(sceneUpdate){
    if(!sceneUpdate || typeof sceneUpdate !== "object") return;
    const wantsMeasurement = sceneUpdate.measurementMode === true || sceneUpdate.showRuler === true || sceneUpdate.showDistance === true;
    if(prevApplySceneUpdateSimpleMeasurement){
      const forwarded = wantsMeasurement
        ? { ...sceneUpdate, measurementMode:false, showRuler:false, showDistance:false }
        : sceneUpdate;
      prevApplySceneUpdateSimpleMeasurement(forwarded);
    }
    ensureSimpleMeasurementState();
    if(wantsMeasurement && currentStageAllowsSimpleMeasurement()){
      lab.measurementMode = true;
      lab.simpleDistanceReadout = true;
      lab.showRuler = false;
      lab.showDistance = false;
      window.renderMeasurementToolbar();
      if(typeof addSystemLog === "function") addSystemLog("AI 已开启距离读数测量工具。请读取物距和像距数字，并在对话中比较它们。", {showInChat:false});
    }else if(wantsMeasurement && !currentStageAllowsSimpleMeasurement()){
      lab.measurementMode = false;
      lab.simpleDistanceReadout = false;
      lab.showRuler = false;
      lab.showDistance = false;
      window.renderMeasurementToolbar();
    }
    if(sceneUpdate.measurementMode === false || sceneUpdate.showRuler === false || sceneUpdate.showDistance === false){
      lab.measurementMode = false;
      lab.simpleDistanceReadout = false;
      lab.showRuler = false;
      lab.showDistance = false;
      window.renderMeasurementToolbar();
    }
  };
  const prevDrawSimpleMeasurement = typeof draw === "function" ? draw : null;
  draw = function(){
    if(prevDrawSimpleMeasurement) prevDrawSimpleMeasurement();
    if(window.lab && (lab.measurementMode || lab.simpleDistanceReadout) && !currentStageAllowsSimpleMeasurement()){
      lab.measurementMode = false;
      lab.simpleDistanceReadout = false;
      lab.showRuler = false;
      lab.showDistance = false;
    }
    window.renderMeasurementToolbar();
  };
  document.addEventListener("DOMContentLoaded", () => {
    installSimpleMeasurementPanel();
    window.renderMeasurementToolbar();
  });
})();




/* ===== Manual two-point measurement tool override =====
   The measurement aid is now a real student-operated tool:
   students drag the two endpoints to the two points they want to compare,
   read the tool length, and tell the AI tutor. The system does NOT record
   object/image trials and does NOT show passive objectDistance/imageDistance numbers. */
(function(){
  function mEsc(v){
    return String(v ?? "")
      .replaceAll("&","&amp;")
      .replaceAll("<","&lt;")
      .replaceAll(">","&gt;")
      .replaceAll('"',"&quot;")
      .replaceAll("'","&#39;");
  }
  function clamp(v,min,max){ return Math.max(min, Math.min(max, v)); }
  function active(){ return Boolean(window.lab && (lab.measurementMode || lab.showRuler || lab.manualDistanceMeasurement)); }
  function currentStageAllowsManualMeasurement(){
    try{
      const route = typeof labGetSavedRoute === "function" ? labGetSavedRoute() : (window.inquiryRoadmap || inquiryRoadmap || []);
      const rawIdx = Number(window.currentStageIndex ?? localStorage.getItem("currentStageIndex") ?? currentStageIndex ?? 0) || 0;
      const idx = Math.max(0, Math.min(rawIdx, Math.max(route.length - 1, 0)));
      const stage = route[idx] || {};
      const updates = Array.isArray(stage.allowedSceneUpdates) ? stage.allowedSceneUpdates : [];
      const required = Array.isArray(stage.requiredMaterials) ? stage.requiredMaterials : [];
      const stageText = [
        stage.title, stage.stageName, stage.experimentTask, stage.inquiryTask,
        stage.studentAction, stage.tutorAction, stage.thinkingGoal,
        stage.pedagogicalMove, stage.conflictSource, stage.advanceCondition,
        ...(Array.isArray(stage.completionEvidence) ? stage.completionEvidence : [])
      ].filter(Boolean).join(" ");
      return Boolean(
        updates.some(k => ["showDistance", "measurementMode", "showRuler"].includes(k)) ||
        required.some(id => /ruler|刻度|直尺|尺|measure|distance|物距|像距/i.test(String(id))) ||
        /刻度尺|直尺|测量|距离|物距|像距|等距|读数|比较.*距离/.test(stageText)
      );
    }catch{ return true; }
  }
  function ensureManualTool(){
    if(!window.lab) return null;
    if(!lab.manualMeasurementTool || typeof lab.manualMeasurementTool !== "object"){
      const baseY = Math.min((lab.tableY || height * .7) + 92, height - 86);
      const baseX = Math.max(80, Math.min((lab.mirrorX || width * .56) - 220, width - 300));
      lab.manualMeasurementTool = {
        x1: Math.round(baseX),
        y1: Math.round(baseY),
        x2: Math.round(baseX + 150),
        y2: Math.round(baseY),
        dragging: null,
        used: false,
        visible: false
      };
    }
    const t = lab.manualMeasurementTool;
    t.x1 = clamp(Number(t.x1) || 80, 20, width - 20);
    t.x2 = clamp(Number(t.x2) || 220, 20, width - 20);
    t.y1 = clamp(Number(t.y1) || height - 86, 40, height - 30);
    t.y2 = clamp(Number(t.y2) || height - 86, 40, height - 30);
    t.visible = active();
    return t;
  }
  function measureLength(){
    const t = ensureManualTool();
    if(!t) return null;
    const dx = Number(t.x2) - Number(t.x1);
    const dy = Number(t.y2) - Number(t.y1);
    const d = Math.sqrt(dx*dx + dy*dy);
    return Number.isFinite(d) ? Math.round(d) : null;
  }
  function pointDist(x,y,px,py){ return Math.sqrt((x-px)*(x-px)+(y-py)*(y-py)); }
  function distanceToSegment(px,py,x1,y1,x2,y2){
    const dx=x2-x1, dy=y2-y1;
    if(dx===0 && dy===0) return pointDist(px,py,x1,y1);
    const u = Math.max(0, Math.min(1, ((px-x1)*dx+(py-y1)*dy)/(dx*dx+dy*dy)));
    return pointDist(px,py,x1+u*dx,y1+u*dy);
  }
  function hitManualTool(mx,my){
    const t = ensureManualTool();
    if(!t || !active()) return null;
    if(pointDist(mx,my,t.x1,t.y1) <= 18) return "p1";
    if(pointDist(mx,my,t.x2,t.y2) <= 18) return "p2";
    if(distanceToSegment(mx,my,t.x1,t.y1,t.x2,t.y2) <= 10) return "line";
    return null;
  }
  const oldDrawDistance = typeof drawDistance === "function" ? drawDistance : null;
  drawDistance = function(imageX, imageY){
    if(active()) return;
    if(oldDrawDistance) oldDrawDistance(imageX, imageY);
  };
  const oldUpdateInfo = typeof updateInfo === "function" ? updateInfo : null;
  updateInfo = function(imageX){
    if(oldUpdateInfo && !active()) oldUpdateInfo(imageX);
    const od = document.getElementById("object-distance");
    const id = document.getElementById("image-distance");
    const h = document.getElementById("object-height");
    if(active()){
      if(od) od.textContent = "用工具测量";
      if(id) id.textContent = "用工具测量";
    }else{
      if(od) od.textContent = "--";
      if(id) id.textContent = "--";
    }
    if(h && window.lab) h.textContent = String(Math.round((lab.tableY || 0) - (lab.objectY || 0))) + " px";
  };
  const oldHandleDrag = typeof handleDrag === "function" ? handleDrag : null;
  handleDrag = function(){
    if(active()){
      const t = ensureManualTool();
      if(mouseIsPressed){
        if(!t.dragging){
          const hit = hitManualTool(mouseX, mouseY);
          if(hit){
            t.dragging = hit;
            t.startX1 = t.x1; t.startY1 = t.y1;
            t.startX2 = t.x2; t.startY2 = t.y2;
            t.startMouseX = mouseX; t.startMouseY = mouseY;
            t.used = true;
            return;
          }
        }else{
          const dx = mouseX - t.startMouseX;
          const dy = mouseY - t.startMouseY;
          if(t.dragging === "p1"){
            t.x1 = clamp(mouseX, 20, width-20);
            t.y1 = clamp(mouseY, 40, height-30);
          }else if(t.dragging === "p2"){
            t.x2 = clamp(mouseX, 20, width-20);
            t.y2 = clamp(mouseY, 40, height-30);
          }else if(t.dragging === "line"){
            t.x1 = clamp(t.startX1 + dx, 20, width-20);
            t.y1 = clamp(t.startY1 + dy, 40, height-30);
            t.x2 = clamp(t.startX2 + dx, 20, width-20);
            t.y2 = clamp(t.startY2 + dy, 40, height-30);
          }
          t.used = true;
          return;
        }
      }else if(t && t.dragging){
        t.dragging = null;
        if(typeof addSystemLog === "function") addSystemLog("学生调整了测量工具，当前工具读数约 " + measureLength() + " px。", {showInChat:false});
        return;
      }
    }
    if(oldHandleDrag) oldHandleDrag();
  };
  function drawManualMeasurementTool(){
    const t = ensureManualTool();
    if(!t || !active()) return;
    push();
    strokeWeight(5);
    stroke(56,189,248,230);
    line(t.x1,t.y1,t.x2,t.y2);
    strokeWeight(2);
    stroke(226,232,240,210);
    line(t.x1,t.y1-14,t.x1,t.y1+14);
    line(t.x2,t.y2-14,t.x2,t.y2+14);
    noStroke();
    fill(15,23,42,235);
    circle(t.x1,t.y1,28);
    circle(t.x2,t.y2,28);
    fill(125,211,252);
    circle(t.x1,t.y1,14);
    circle(t.x2,t.y2,14);
    fill("#e0f2fe");
    textAlign(CENTER,CENTER);
    textSize(11);
    text("A",t.x1,t.y1-26);
    text("B",t.x2,t.y2-26);
    const mx=(t.x1+t.x2)/2, my=(t.y1+t.y2)/2;
    const label = "工具读数：" + measureLength() + " px";
    textSize(13);
    const w = textWidth(label) + 22;
    fill(2,6,23,230);
    stroke(56,189,248,160);
    strokeWeight(1);
    rect(mx-w/2, my-46, w, 30, 9);
    noStroke();
    fill("#f8fafc");
    text(label, mx, my-31);
    pop();
  }
  function installManualToolbar(){
    let box = document.getElementById("measurement-toolbar");
    if(!box){
      box = document.createElement("div");
      box.id = "measurement-toolbar";
      box.className = "measurement-toolbar";
      document.querySelector(".lab")?.appendChild(box);
    }
    box.style.pointerEvents = "none";
  }
  window.renderMeasurementToolbar = function(){
    installManualToolbar();
    const box = document.getElementById("measurement-toolbar");
    if(!box) return;
    const visible = active();
    box.style.display = visible ? "block" : "none";
    if(!visible){ box.innerHTML = ""; return; }
    const len = measureLength();
    box.innerHTML = [
      '<div><b>测量工具：双端点距离尺</b></div>',
      '<div style="margin-top:6px;color:#e0f2fe;">当前工具读数：<b>'+mEsc(len ?? "--")+'</b> px</div>',
      '<div style="margin-top:6px;color:#cbd5e1;font-size:12px;line-height:1.5;">拖动 A、B 两端对齐要测量的两个点。先测“物体到镜面”，再测“镜面到像”。读出工具上的数字并告诉 AI 导师；系统不会自动记录。</div>'
    ].join('');
  };
  window.recordMeasurementCapability = function(){
    if(!window.lab) return;
    lab.measurementMode = true;
    lab.manualDistanceMeasurement = true;
    lab.simpleDistanceReadout = false;
    lab.showRuler = false;
    lab.showDistance = false;
    ensureManualTool();
    window.renderMeasurementToolbar();
    if(typeof addSystemLog === "function") addSystemLog("已开启双端点测量工具。请拖动 A、B 两端自行测出距离，不需要系统记录。", {showInChat:false});
  };
  window.resetRulerToMeasurementTargetCapability = function(){
    window.recordMeasurementCapability();
  };
  const oldApplySceneUpdate = typeof applySceneUpdate === "function" ? applySceneUpdate : null;
  applySceneUpdate = function(sceneUpdate){
    if(!sceneUpdate || typeof sceneUpdate !== "object") return;
    const wantsMeasurement = sceneUpdate.measurementMode === true || sceneUpdate.showRuler === true || sceneUpdate.showDistance === true;
    if(oldApplySceneUpdate){
      const forwarded = wantsMeasurement
        ? { ...sceneUpdate, measurementMode:false, showRuler:false, showDistance:false }
        : sceneUpdate;
      oldApplySceneUpdate(forwarded);
    }
    if(wantsMeasurement && currentStageAllowsManualMeasurement()){
      lab.measurementMode = true;
      lab.manualDistanceMeasurement = true;
      lab.simpleDistanceReadout = false;
      lab.showRuler = false;
      lab.showDistance = false;
      ensureManualTool();
      window.renderMeasurementToolbar();
      if(typeof addSystemLog === "function") addSystemLog("AI 已开启双端点测量工具。请拖动两端测量距离读数。", {showInChat:false});
    }else if(wantsMeasurement && !currentStageAllowsManualMeasurement()){
      lab.measurementMode = false;
      lab.manualDistanceMeasurement = false;
      lab.simpleDistanceReadout = false;
      lab.showRuler = false;
      lab.showDistance = false;
      window.renderMeasurementToolbar();
    }
    if(sceneUpdate.measurementMode === false || sceneUpdate.showRuler === false || sceneUpdate.showDistance === false){
      lab.measurementMode = false;
      lab.manualDistanceMeasurement = false;
      lab.simpleDistanceReadout = false;
      lab.showRuler = false;
      lab.showDistance = false;
      window.renderMeasurementToolbar();
    }
  };
  const oldGetLabState = typeof getLabState === "function" ? getLabState : null;
  getLabState = function(){
    const base = oldGetLabState ? oldGetLabState() : {};
    const visible = active();
    const t = ensureManualTool();
    const length = visible ? measureLength() : null;
    delete base.distanceReadout;
    return {
      ...base,
      measurementMode: visible,
      showRuler: false,
      showDistance: false,
      measurementStep: visible ? "manual_two_point" : "idle",
      measurementRecords: { mode:"manual_no_record", trials:[] },
      manualMeasurementTool: visible && t ? {
        visible: true,
        x1: Math.round(t.x1), y1: Math.round(t.y1),
        x2: Math.round(t.x2), y2: Math.round(t.y2),
        measuredLength: length,
        used: Boolean(t.used),
        note: "学生拖动两端自行测量。该读数不是系统自动记录的物距/像距。"
      } : { visible:false },
      ruler: visible && t ? { measuringTarget:"manual_two_point", measuredLength:length } : null,
      directDistanceReadoutHidden: true
    };
  };
  const oldDraw = typeof draw === "function" ? draw : null;
  draw = function(){
    if(oldDraw) oldDraw();
    if(window.lab && active() && !currentStageAllowsManualMeasurement()){
      lab.measurementMode = false;
      lab.manualDistanceMeasurement = false;
      lab.simpleDistanceReadout = false;
      lab.showRuler = false;
      lab.showDistance = false;
    }
    drawManualMeasurementTool();
    window.renderMeasurementToolbar();
  };
  document.addEventListener("DOMContentLoaded", () => {
    installManualToolbar();
    window.renderMeasurementToolbar();
  });
})();



/* ===== Manual A/B distance ruler: no system recording, no passive distance answers ===== */
(function(){
  const PATCH_TAG = "manual_ab_distance_tool_no_records_v2";
  if (window.__manualABDistanceToolPatch === PATCH_TAG) return;
  window.__manualABDistanceToolPatch = PATCH_TAG;

  function safeLab(){
    if (typeof lab === "undefined" || !lab) return null;
    if (!window.lab) window.lab = lab;
    return lab;
  }
  function clamp(v,min,max){ return Math.max(min, Math.min(max, v)); }
  function currentImageX(){ const l=safeLab(); return l ? 2*l.mirrorX-l.objectX : 0; }
  function measuredLength(){ const l=safeLab(); return l?.manualRuler ? Math.round(Math.abs(l.manualRuler.x2-l.manualRuler.x1)) : 0; }
  function toolVisible(){ const l=safeLab(); return Boolean(l && (l.measurementMode || l.showRuler || l.showDistance || l.manualMeasurement?.toolVisible)); }

  function installManualMeasureStyle(){
    if (document.getElementById("manual-ab-distance-tool-style")) return;
    const style=document.createElement("style");
    style.id="manual-ab-distance-tool-style";
    style.textContent=`
      .measurement-toolbar.manual-ab-tool{max-width:520px!important;border-color:rgba(125,211,252,.55)!important;background:rgba(2,6,23,.91)!important;}
      .measurement-toolbar.manual-ab-tool .readout{display:inline-block;margin-top:6px;padding:5px 9px;border-radius:999px;background:#082f49;color:#e0f2fe;border:1px solid rgba(125,211,252,.35);font-weight:900;}
      .measurement-toolbar.manual-ab-tool .hint{margin-top:6px;color:#cbd5e1;line-height:1.65;}
      .measurement-toolbar.manual-ab-tool .warn{margin-top:6px;color:#fbbf24;line-height:1.55;}
      .measurement-toolbar.manual-ab-tool button{display:none!important;}
    `;
    document.head.appendChild(style);
  }

  function ensureManualRuler(){
    const l=safeLab();
    if(!l) return null;
    if(!l.manualRuler){
      l.manualRuler={x1:0,x2:0,y:0,dragging:false,dragPart:null,dragStartX:0,dragStartY:0,startX1:0,startX2:0,startY:0};
    }
    const r=l.manualRuler;
    if(!Number.isFinite(r.x1) || !Number.isFinite(r.x2) || !Number.isFinite(r.y) || r.x1===0 && r.x2===0){
      const y = clamp((l.tableY || (typeof height!=="undefined" ? height*.7 : 520)) + 76, 80, (typeof height!=="undefined" ? height-92 : 620));
      const mx = Number(l.mirrorX || (typeof width!=="undefined" ? width*.56 : 500));
      r.x1 = Math.round(clamp(mx-285, 30, (typeof width!=="undefined" ? width-60 : 900)));
      r.x2 = Math.round(clamp(mx-135, 60, (typeof width!=="undefined" ? width-30 : 930)));
      r.y = Math.round(y);
    }
    l.ruler = {
      ...(l.ruler || {}),
      x1: r.x1,
      x2: r.x2,
      y: r.y,
      measuredLength: measuredLength(),
      manualReadout: true,
      measuringTarget: inferCurrentTarget()
    };
    l.manualMeasurement = {
      toolVisible: Boolean(l.measurementMode || l.showRuler || l.showDistance),
      mode: "manual_ab_distance_readout",
      recordingRequired: false,
      systemRecordsData: false,
      studentMustReportReadout: true,
      measuredLength: measuredLength(),
      inferredTarget: inferCurrentTarget()
    };
    return r;
  }

  function inferCurrentTarget(){
    const l=safeLab();
    if(!l || !l.manualRuler) return null;
    const r=l.manualRuler;
    const img=currentImageX();
    const near=(a,b,t=22)=>Math.abs(Number(a)-Number(b))<=t;
    const unordered=(a,b,x,y)=> (near(a,x)&&near(b,y)) || (near(a,y)&&near(b,x));
    if(unordered(r.x1,r.x2,l.objectX,l.mirrorX)) return "object_distance";
    if(unordered(r.x1,r.x2,l.mirrorX,img)) return "image_distance";
    return null;
  }

  function setManualMeasurementMode(reason=""){
    const l=safeLab();
    if(!l) return;
    l.measurementMode=true;
    l.showRuler=true;
    l.showDistance=false; // 关闭旧的黄色物距/像距直接答案线
    l.measurementStep="manual_readout";
    l.measurementRecords=null; // 新版不再要求也不保存系统记录
    ensureManualRuler();
    renderManualMeasurementToolbar();
    if(reason && typeof addSystemLog==="function") addSystemLog(reason,{showInChat:false});
  }
  window.setManualMeasurementMode = setManualMeasurementMode;

  function resetManualDistanceTool(){
    const l=safeLab(); if(!l) return;
    l.manualRuler=null;
    ensureManualRuler();
    renderManualMeasurementToolbar();
    if(typeof addSystemLog==="function") addSystemLog("已重置 A/B 距离尺。请自己拖动两端对齐要测量的两个位置。",{showInChat:false});
  }
  window.resetRulerToMeasurementTargetCapability = resetManualDistanceTool;

  function renderManualMeasurementToolbar(){
    installManualMeasureStyle();
    const l=safeLab();
    if(!l) return;
    let box=document.getElementById("measurement-toolbar");
    if(!box){
      box=document.createElement("div");
      box.id="measurement-toolbar";
      box.className="measurement-toolbar manual-ab-tool";
      document.querySelector(".lab")?.appendChild(box);
    }
    const visible=toolVisible();
    box.style.display=visible?"block":"none";
    if(!visible){ box.innerHTML=""; return; }
    ensureManualRuler();
    const target=inferCurrentTarget();
    const targetText=target==="object_distance"?"当前接近：物体—镜面区间":target==="image_distance"?"当前接近：镜面—像区间":"当前未自动判定区间，请按 A-B 读数自行判断";
    box.classList.add("manual-ab-tool");
    box.innerHTML=`
      <div><b>证据获取：A/B 距离尺</b></div>
      <div class="readout">A-B 工具读数：${measuredLength()} px</div>
      <div class="hint">拖动 A、B 两个端点，把它们分别对准要测量的两个位置。先测“物体到镜面”，再测“镜面到像”，然后把你读到的两个数字直接告诉 AI 导师。</div>
      <div style="margin-top:5px;color:${target?"#86efac":"#fbbf24"};">${targetText}</div>
      <div class="warn">新版不会自动记录第一组/第二组数据，也没有“读取当前工具读数”按钮；如果导师要求系统记录，请直接告诉它：我已经用工具读出了数字。</div>`;
  }

  function drawManualDistanceTool(){
    const l=safeLab();
    if(!l || !toolVisible()) return;
    const r=ensureManualRuler();
    if(!r) return;
    const len=measuredLength();
    const y=r.y;
    push();
    strokeWeight(3);
    stroke(56,189,248,235);
    line(r.x1,y,r.x2,y);
    // tick marks
    const left=Math.min(r.x1,r.x2), right=Math.max(r.x1,r.x2);
    strokeWeight(1.2);
    stroke(125,211,252,185);
    const ticks=10;
    for(let i=0;i<=ticks;i++){
      const x=left+(right-left)*i/ticks;
      const h=i%5===0?16:9;
      line(x,y-h/2,x,y+h/2);
    }
    // projection guide lines
    drawingContext.setLineDash([5,6]);
    stroke(125,211,252,110);
    line(r.x1, y, r.x1, Math.max(40, l.tableY-250));
    line(r.x2, y, r.x2, Math.max(40, l.tableY-250));
    drawingContext.setLineDash([]);
    // handles
    noStroke();
    fill(14,165,233);
    ellipse(r.x1,y,20,20);
    ellipse(r.x2,y,20,20);
    fill(2,6,23);
    textAlign(CENTER,CENTER);
    textSize(12);
    text("A",r.x1,y);
    text("B",r.x2,y);
    fill(224,242,254);
    textSize(13);
    text(`A-B：${len} px`,(r.x1+r.x2)/2,y-24);
    fill(148,163,184);
    textSize(11);
    text("拖动端点测量距离",(r.x1+r.x2)/2,y+27);
    pop();
  }

  function distanceToSegment(px,py,x1,y1,x2,y2){
    const A=px-x1,B=py-y1,C=x2-x1,D=y2-y1;
    const dot=A*C+B*D, lenSq=C*C+D*D;
    let t=lenSq?dot/lenSq:0; t=Math.max(0,Math.min(1,t));
    const x=x1+t*C, y=y1+t*D;
    return Math.hypot(px-x,py-y);
  }
  function hitRulerPart(mx,my){
    if(!toolVisible()) return null;
    const r=ensureManualRuler(); if(!r) return null;
    if(Math.hypot(mx-r.x1,my-r.y)<=16) return "a";
    if(Math.hypot(mx-r.x2,my-r.y)<=16) return "b";
    if(distanceToSegment(mx,my,r.x1,r.y,r.x2,r.y)<=10) return "line";
    return null;
  }

  const prevDraw=typeof draw==="function"?draw:null;
  draw=function(){
    if(prevDraw) prevDraw();
    const l=safeLab();
    if(l){
      // 把旧补丁可能重新建出来的 measurementRecords 清空，避免后端误以为需要系统记录。
      if(l.measurementMode || l.showRuler || l.manualMeasurement?.toolVisible){
        l.measurementStep="manual_readout";
        l.measurementRecords=null;
        l.showDistance=false;
        ensureManualRuler();
      }
    }
    drawManualDistanceTool();
    renderManualMeasurementToolbar();
  };

  const prevMousePressed=typeof mousePressed==="function"?mousePressed:null;
  mousePressed=function(){
    const l=safeLab();
    const part=hitRulerPart(mouseX,mouseY);
    if(l && part){
      const r=ensureManualRuler();
      r.dragging=true; r.dragPart=part;
      r.dragStartX=mouseX; r.dragStartY=mouseY;
      r.startX1=r.x1; r.startX2=r.x2; r.startY=r.y;
      return false;
    }
    return prevMousePressed?prevMousePressed():undefined;
  };

  const prevMouseDragged=typeof mouseDragged==="function"?mouseDragged:null;
  mouseDragged=function(){
    const l=safeLab();
    if(l?.manualRuler?.dragging){
      const r=l.manualRuler;
      const dx=mouseX-r.dragStartX;
      const dy=mouseY-r.dragStartY;
      const minX=24, maxX=(typeof width!=="undefined"?width-24:980);
      const minY=70, maxY=(typeof height!=="undefined"?height-70:650);
      if(r.dragPart==="a") r.x1=Math.round(clamp(r.startX1+dx,minX,maxX));
      else if(r.dragPart==="b") r.x2=Math.round(clamp(r.startX2+dx,minX,maxX));
      else if(r.dragPart==="line"){
        r.x1=Math.round(clamp(r.startX1+dx,minX,maxX));
        r.x2=Math.round(clamp(r.startX2+dx,minX,maxX));
        r.y=Math.round(clamp(r.startY+dy,minY,maxY));
      }
      ensureManualRuler();
      renderManualMeasurementToolbar();
      return false;
    }
    return prevMouseDragged?prevMouseDragged():undefined;
  };

  const prevMouseReleased=typeof mouseReleased==="function"?mouseReleased:null;
  mouseReleased=function(){
    const l=safeLab();
    if(l?.manualRuler?.dragging){
      l.manualRuler.dragging=false;
      l.manualRuler.dragPart=null;
      ensureManualRuler();
      if(typeof addSystemLog==="function") addSystemLog(`学生调整了 A/B 距离尺，当前工具读数约 ${measuredLength()} px。`,{showInChat:false});
      renderManualMeasurementToolbar();
      return false;
    }
    return prevMouseReleased?prevMouseReleased():undefined;
  };

  const prevApplySceneUpdate=typeof applySceneUpdate==="function"?applySceneUpdate:null;
  applySceneUpdate=function(sceneUpdate){
    if(prevApplySceneUpdate) prevApplySceneUpdate(sceneUpdate);
    if(!sceneUpdate || typeof sceneUpdate!=="object") return;
    const wants=sceneUpdate.measurementMode===true || sceneUpdate.showRuler===true || sceneUpdate.showDistance===true;
    const closes=sceneUpdate.measurementMode===false || sceneUpdate.showRuler===false || sceneUpdate.showDistance===false;
    const l=safeLab(); if(!l) return;
    if(wants){
      setManualMeasurementMode("AI 已开启 A/B 距离尺。请拖动两端自己测量，系统不会自动记录数据。");
    }
    if(closes && !wants){
      l.measurementMode=false; l.showRuler=false; l.showDistance=false; l.manualMeasurement={...(l.manualMeasurement||{}),toolVisible:false};
      renderManualMeasurementToolbar();
    }
  };

  const prevGetLabState=typeof getLabState==="function"?getLabState:null;
  getLabState=function(){
    const base=prevGetLabState?prevGetLabState():{};
    const l=safeLab();
    if(!l) return base;
    ensureManualRuler();
    const visible=toolVisible();
    return {
      ...base,
      showDistance:false,
      measurementMode:Boolean(visible),
      showRuler:Boolean(visible),
      measurementStep: visible ? "manual_readout" : "idle",
      measurementRecords:null,
      ruler:{
        x1:Math.round(l.manualRuler.x1),
        x2:Math.round(l.manualRuler.x2),
        y:Math.round(l.manualRuler.y),
        measuredLength:measuredLength(),
        manualReadout:true,
        measuringTarget:inferCurrentTarget()
      },
      manualMeasurement:{
        toolVisible:Boolean(visible),
        mode:"manual_ab_distance_readout",
        recordingRequired:false,
        systemRecordsData:false,
        studentMustReportReadout:true,
        measuredLength:measuredLength(),
        inferredTarget:inferCurrentTarget()
      }
    };
  };

  const prevUpdateInfo=typeof updateInfo==="function"?updateInfo:null;
  updateInfo=function(imageX){
    // 不再把物距/像距直接显示给学生，避免变成“系统给答案”。真实数值仍保留在 labState 供物理模型使用。
    const od=document.getElementById("object-distance");
    const id=document.getElementById("image-distance");
    const ht=document.getElementById("object-height");
    if(od) od.textContent="用 A/B 尺测量";
    if(id) id.textContent="用 A/B 尺测量";
    if(ht && safeLab()) ht.textContent=`${Math.round(lab.tableY-lab.objectY)} px`;
  };

  window.recordMeasurementCapability=function(){
    setManualMeasurementMode();
    if(typeof addSystemLog==="function") addSystemLog("新版测量工具不会自动记录数据。请直接把你用 A/B 距离尺读出的物距和像距告诉 AI 导师。",{showInChat:true});
  };

  document.addEventListener("DOMContentLoaded",()=>{
    installManualMeasureStyle();
    renderManualMeasurementToolbar();
  });
})();

