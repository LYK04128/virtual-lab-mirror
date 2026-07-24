# 核心概念版本与修改建议 API

所有成功响应：

```json
{
  "ok": true,
  "data": {},
  "errors": [],
  "warnings": []
}
```

所有失败响应：

```json
{
  "ok": false,
  "data": null,
  "errors": [
    {
      "code": "CONCEPT_VERSION_CONFLICT",
      "message": "...",
      "path": "",
      "details": null
    }
  ],
  "warnings": []
}
```

## 概念包

### `GET /api/concepts/packages/:experimentId`

读取当前发布版本。

### `GET /api/concepts/packages/:experimentId/versions`

读取版本清单。

### `GET /api/concepts/packages/:experimentId/versions/:version`

读取指定历史版本。

### `POST /api/concepts/packages/:experimentId/import`

初始化版本仓库。请求可传：

```json
{
  "conceptPackage": { "...": "符合 concept-package.schema.json" }
}
```

也可传旧格式：

```json
{
  "legacyPackage": { "coreConcepts": [] },
  "createdBy": { "actorType": "teacher", "actorId": "teacher_001" }
}
```

仅允许初始化一次。

### `POST /api/concepts/packages/:experimentId/restore/:version`

从历史版本创建一个新的发布版本，不回退或删除版本历史。

## 修改建议

### `POST /api/concepts/revisions`

创建教师修改草稿。

```json
{
  "experimentId": "plane_mirror",
  "revisionType": "clarify_definition",
  "teacherComment": "补充反射光进入眼睛的实验解释。",
  "changes": [
    {
      "operation": "update_field",
      "targetConceptId": "concept_virtual_image",
      "path": "/definition",
      "value": "...",
      "reason": "..."
    }
  ],
  "createdBy": {
    "actorType": "teacher",
    "actorId": "teacher_001"
  }
}
```

### `GET /api/concepts/revisions?experimentId=plane_mirror&status=draft`

列出修改建议。

### `GET /api/concepts/revisions/:proposalId`

读取修改建议详情。

### `POST /api/concepts/revisions/:proposalId/validate`

执行结构与语义校验，并保存校验结果。

### `POST /api/concepts/revisions/:proposalId/preview`

返回：

- 修改后的预览概念包；
- 修改前后差异；
- 受影响路线阶段；
- 当前会话不自动切换版本的策略。

请求体可携带当前结构化路线：

```json
{ "roadmap": { "...": "符合 roadmap.schema.json" } }
```

### `POST /api/concepts/revisions/:proposalId/publish`

发布新版本。版本冲突或校验失败时拒绝发布。

### `POST /api/concepts/revisions/:proposalId/reject`

```json
{ "reason": "教师决定保留当前定义" }
```
