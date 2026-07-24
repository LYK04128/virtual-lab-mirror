# 集成说明

## 1. 复制目录

复制以下目录到项目根目录：

```text
schemas/
services/contracts/
services/concepts/
tests/contracts/
tests/concepts/
tests/fixtures/contracts/
scripts/
docs/contracts/
docs/concepts/
data/concept-packages/README.md
```

## 2. 挂载 API

在 `server.js` 顶部加入：

```js
import { registerConceptRevisionApi } from "./services/concepts/conceptApi.js";
```

在最终 `/api` 404 fallback 之前加入：

```js
registerConceptRevisionApi(app, {
  rootDir: path.join(__dirname, "data", "concept-packages")
});
```

也可以使用：

```text
integration/server-concepts-api.patch
```

## 3. 验证

```powershell
node scripts/validate-contracts.mjs
node --test tests/contracts/run-all.mjs
node --test tests/concepts/run-all.mjs
node scripts/smoke-concept-revision.mjs
npm test
```

## 4. Git 检查

本次集成允许修改：

```text
server.js
```

但只允许出现：

- 一个 API 注册函数 import；
- 一个位于 `/api` fallback 之前的注册调用。

以下文件不应变化：

```text
graph/index.js
services/legacyTutorLogic.js
services/stageAuthorityPolicy.js
services/sessionControl.js
graph/nodes/legacyTutorNode.js
```

## 5. 数据安全

运行时生成的概念版本与建议不建议直接提交 Git。生产环境使用独立 `CONCEPT_DATA_DIR`，并对该目录进行备份。
