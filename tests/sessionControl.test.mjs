import assert from 'node:assert/strict';
import {
  resolveSessionRoute,
  applyRouteRevision,
  startTeacherIntervention,
  getActiveTeacherIntervention,
  consumeTeacherIntervention,
  resetSessionControl
} from '../services/sessionControl.js';

const sessionId='test_session';
resetSessionControl(sessionId);
const roadmap=[{id:'s1',title:'阶段1'},{id:'s2',title:'阶段2'}];
let state=resolveSessionRoute(sessionId,roadmap,0);
assert.equal(state.routeVersion,1);
assert.deepEqual(state.activeRoadmap,roadmap);

const intervention=startTeacherIntervention(sessionId,{instruction:'下一轮先确认已有证据',remainingTurns:1});
assert.equal(intervention.status,'active');
assert.equal(getActiveTeacherIntervention(sessionId).instruction,'下一轮先确认已有证据');
consumeTeacherIntervention(sessionId);
assert.equal(getActiveTeacherIntervention(sessionId),null);

const revision=applyRouteRevision(sessionId,{
  type:'insert_after_current',
  currentStageIndex:0,
  source:'teacher',
  stage:{id:'support',title:'补充阶段'}
});
assert.equal(revision.routeState.routeVersion,2);
assert.equal(revision.routeState.activeRoadmap[0].id,'s1');
assert.equal(revision.routeState.activeRoadmap[1].id,'support');
assert.equal(revision.routeState.activeRoadmap[2].id,'s2');
console.log('sessionControl tests passed');
