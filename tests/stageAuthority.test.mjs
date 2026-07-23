import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here=path.dirname(fileURLToPath(import.meta.url));
const root=path.resolve(here,'..');
const server=fs.readFileSync(path.join(root,'server.js'),'utf8');
const graph=fs.readFileSync(path.join(root,'graph/index.js'),'utf8');
const html=fs.readFileSync(path.join(root,'mirror_lab.html'),'utf8');

assert.match(graph,/contextBuilder[\s\S]*conceptTaskCompiler[\s\S]*legacyTutor[\s\S]*completionFinalizer[\s\S]*responseNormalizer/);
assert.doesNotMatch(graph,/completionGuardNode\)/);
assert.doesNotMatch(graph,/dialogueConstraintGuardNode\)/);

assert.doesNotMatch(server,/maybeApplyAutomaticRouteAdjustment/);
assert.doesNotMatch(server,/normalisedStageProgress\.shouldAdvance\s*=\s*false/);
assert.doesNotMatch(server,/normalisedStageProgress\.currentStageCompleted\s*=\s*false/);
assert.doesNotMatch(server,/finalEvaluation\.canGenerateReport\s*\)/);

assert.match(server,/routeContractAssessment:\s*isFinalStageNow\s*\?\s*null\s*:\s*preModelRouteContractAssessment/);
assert.match(server,/shouldRouteContractVeto\(\{/);
assert.match(server,/composeStudentFacingClosure\(\{/);
assert.doesNotMatch(server,/在生成报告前，还差一个具体步骤/);
assert.match(server,/replyForGrounding = routeDecision\.shouldGenerateReport \? cleanedReply : enforceOneQuestion\(cleanedReply\)/);

const evaluationPos=server.indexOf('finalEvaluation = await generateFinalEvaluationNode');
const reportPos=server.indexOf('experimentReport = await generateExperimentReportNode',evaluationPos);
assert.ok(evaluationPos>=0 && reportPos>evaluationPos,'final evaluation must run before report generation');

assert.equal((html.match(/session_control_ui\.js/g)||[]).length,1);
assert.equal((html.match(/stage_resource_lifecycle\.js/g)||[]).length,1);
console.log('stage authority tests passed');
