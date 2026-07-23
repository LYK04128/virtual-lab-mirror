import assert from 'node:assert/strict';
import { shouldRouteContractVeto } from '../services/stageAuthorityPolicy.js';

assert.equal(shouldRouteContractVeto({
  isFinalStage:true,
  routeContractComplete:false,
  tutorCanAdvance:false,
  finalCompletionForce:true
}),false,'final-stage prior evidence slots must never veto closure');

assert.equal(shouldRouteContractVeto({
  isFinalStage:true,
  routeContractComplete:false,
  tutorCanAdvance:true,
  finalCompletionForce:false
}),false,'final-stage tutor decision must remain authoritative');

assert.equal(shouldRouteContractVeto({
  isFinalStage:false,
  routeContractComplete:false,
  tutorCanAdvance:true,
  finalCompletionForce:false
}),true,'ordinary-stage behavior remains unchanged');

assert.equal(shouldRouteContractVeto({
  isFinalStage:false,
  routeContractComplete:true,
  tutorCanAdvance:true,
  finalCompletionForce:false
}),false);
console.log('stage authority policy tests passed');
