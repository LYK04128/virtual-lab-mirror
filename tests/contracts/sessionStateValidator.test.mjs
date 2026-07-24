import test from "node:test";
import assert from "node:assert/strict";
import { validateSessionState } from "../../services/contracts/sessionStateValidator.js";
import { clone, readJson } from "./helpers.mjs";

const roadmap = readJson("tests/fixtures/contracts/valid/roadmap.valid.json");
const sessionState = readJson("tests/fixtures/contracts/valid/session-state.valid.json");

test("valid session state is consistent with active roadmap", () => {
  const result = validateSessionState(sessionState, { roadmap });
  assert.equal(result.valid, true, JSON.stringify(result.errors));
});

test("stage ID and index mismatch is rejected", () => {
  const state = clone(sessionState);
  state.routeState.currentStageIndex = 2;
  const result = validateSessionState(state, { roadmap });
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((item) => item.code === "stage_index_mismatch"));
});

test("claim cannot reference missing evidence", () => {
  const state = clone(sessionState);
  state.learnerState.claims[0].evidenceRefs = ["missing_evidence"];
  const result = validateSessionState(state, { roadmap });
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((item) => item.code === "claim_unknown_evidence"));
});

test("shouldAdvance requires currentStageCompleted", () => {
  const state = clone(sessionState);
  state.tutorState.stageProgress.shouldAdvance = true;
  state.tutorState.stageProgress.currentStageCompleted = false;
  state.tutorState.stageProgress.nextStageIndex = 2;
  const result = validateSessionState(state, { roadmap });
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((item) => item.code === "advance_without_completion"));
});

test("completed session cannot retain pending teacher commands", () => {
  const state = clone(sessionState);
  state.status = "completed";
  state.reportState = { status: "ready", reportId: "report_001", generatedAt: "2026-07-23T12:10:00Z" };
  state.teacherControlState.pendingCommandIds = ["teacher_cmd_pending_001"];
  const result = validateSessionState(state, { roadmap });
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((item) => item.code === "pending_commands_after_completion"));
});
