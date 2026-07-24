# 核心概念修改建议后端闭环

本阶段在数据契约与校验层之上完成以下能力：

1. 核心概念包以不可变版本存储；
2. 教师修改建议以草稿独立保存；
3. 支持校验、预览、发布和拒绝；
4. 自动生成修改前后差异；
5. 分析受影响的教学路线阶段；
6. 运行中的实验会话不会自动切换概念版本；
7. 历史版本恢复会创建新版本，不覆盖旧数据。

## 不涉及的稳定逻辑

本模块不读取或写入以下阶段权威字段：

- `shouldAdvance`
- `currentStageCompleted`
- `nextStageIndex`
- `currentStageIndex`
- `sessionStatus`
- `reportGenerated`

它也不修改 `/api/tutor`、AI 导师 Prompt 或 LangGraph 主链。

## 数据目录

默认目录：

```text
data/concept-packages/
├─ revision-index.json
└─ plane_mirror/
   ├─ index.json
   ├─ versions/
   │  ├─ v1.json
   │  └─ v2.json
   └─ revisions/
      └─ concept_revision_xxx.json
```

生产部署可使用环境变量：

```text
CONCEPT_DATA_DIR=/absolute/path/to/concept-data
```

## 发布原则

- 已发布版本不可原地覆盖；
- `baseVersion` 必须等于当前发布版本；
- 发布后新版本等于 `baseVersion + 1`；
- 版本冲突返回 `CONCEPT_VERSION_CONFLICT`；
- 当前路线只收到影响报告，不会被自动修改；
- 已开始会话继续使用启动时锁定的概念版本。
