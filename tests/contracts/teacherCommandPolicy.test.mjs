import test from "node:test";
import assert from "node:assert/strict";
import { validateTeacherCommand } from "../../services/contracts/teacherCommandPolicy.js";
import { clone, readJson } from "./helpers.mjs";

const roadmap = readJson("tests/fixtures/contracts/valid/roadmap.valid.json");
const sessionState = readJson("tests/fixtures/contracts/valid/session-state.valid.json");
const validCommand = readJson("tests/fixtures/contracts/valid/teacher-command.valid.json");

test("valid material command is authorized", () => {
  const result = validateTeacherCommand(validCommand, { sessionState, roadmap });
  assert.equal(result.valid, true, JSON.stringify(result.errors));
  assert.equal(result.authorized, true);
});

test("teacher command cannot directly write stage authority fields", () => {
  const command = clone(validCommand);
  command.payload.shouldAdvance = true;
  const result = validateTeacherCommand(command, { sessionState, roadmap });
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((item) => item.code === "forbidden_stage_field"));
});

test("current-stage command cannot target a future stage", () => {
  const command = clone(validCommand);
  command.targetStageId = "stage_probe";
  const result = validateTeacherCommand(command, { sessionState, roadmap });
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((item) => item.code === "target_not_current_stage"));
});

test("mastery confirmation must reference real evidence", () => {
  const command = clone(validCommand);
  command.commandId = "teacher_cmd_mastery_test";
  command.type = "confirm_mastery";
  command.payload = { masterySummary: "学生已经根据实验数据掌握当前目标。", evidenceRefs: ["missing_evidence"] };
  const result = validateTeacherCommand(command, { sessionState, roadmap });
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((item) => item.code === "unknown_mastery_evidence"));
});

test("completed session rejects new teaching command", () => {
  const session = clone(sessionState);
  session.status = "completed";
  session.reportState = { status: "ready", reportId: "report_001", generatedAt: "2026-07-23T12:10:00Z" };
  const result = validateTeacherCommand(validCommand, { sessionState: session, roadmap });
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((item) => item.code === "completed_session"));
});
