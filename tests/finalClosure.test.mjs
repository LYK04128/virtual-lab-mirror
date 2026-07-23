import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  composeStudentFacingClosure,
  closingFeedbackContainsNewTask,
  closingFeedbackIsGeneric
} from '../services/finalClosure.js';

const fixture=JSON.parse(fs.readFileSync(new URL('./fixtures/latest_closing_case.json',import.meta.url),'utf8'));
const reply=composeStudentFacingClosure({
  ...fixture,
  dialogueHistory:[
    {role:'student',content:'物距是237，像距是238'},
    {role:'student',content:'物距是464，像距是466'},
    {role:'student',content:'光从蜡烛出发，经过平面镜反射到达观察者'}
  ],
  sessionLogs:[
    {content:'学生移动了物体：物距约 470 px。'},
    {content:'学生调整了 A/B 距离尺。'},
    {content:'学生移动了白纸。'}
  ]
});
assert.doesNotMatch(reply,/在生成报告前|还差|请说明|告诉我|[？?]/);
assert.match(reply,/实验报告已生成/);
assert.match(reply,/查看报告详情/);
assert.match(reply,/来自物体的光经平面镜反射后进入眼睛/);
assert.match(reply,/本次实验中/);
assert.match(reply,/两组物距与像距读数近似相等/);
assert.match(reply,/白纸移动到像附近后纸面没有形成清晰真实像/);
assert.match(reply,/这些证据支持/);
assert.ok(reply.length <= 210,`closing reply should be concise, got ${reply.length} chars`);
assert.equal(closingFeedbackContainsNewTask('请你再回看前面的白纸实验。'),true);
assert.equal(closingFeedbackContainsNewTask('你已经完成实验，并能把证据和解释联系起来。'),false);
assert.equal(closingFeedbackIsGeneric('你已经完成了最后的解释，并能把本次实验中的操作、观察和证据联系起来。'),true);

const safe=composeStudentFacingClosure({
  studentMessage:'会从物体的方向',
  evaluation:{studentFacingFeedback:'你抓住了光最初来自物体这一点。来自物体的光经平面镜反射进入眼睛，人眼沿反射光的方向反向判断，因而觉得像位于镜后。'},
  report:fixture.report
});
assert.match(safe,/你抓住了光最初来自物体这一点/);
assert.match(safe,/本次实验中/);
assert.doesNotMatch(safe,/[？?]/);
assert.match(safe,/实验报告已生成/);
assert.ok(safe.length <= 210,`safe closing reply should be concise, got ${safe.length} chars`);

const screenshotCase=composeStudentFacingClosure({
  studentMessage:'是的，因为像不是光直接产生的，而是在光的反向延长线产生的',
  evaluation:{studentFacingFeedback:'你已经完成了最后的解释，并能把本次实验中的操作、观察和证据联系起来。'},
  report:fixture.report
});
assert.doesNotMatch(screenshotCase,/^你已经完成了最后的解释，并能把本次实验中的操作、观察和证据联系起来。/);
assert.match(screenshotCase,/抓住了关键/);
assert.match(screenshotCase,/物距与像距/);
assert.match(screenshotCase,/白纸/);
assert.match(screenshotCase,/反射/);
assert.ok(screenshotCase.length <= 210,`screenshot closing reply should be concise, got ${screenshotCase.length} chars`);
console.log('final closure tests passed');
