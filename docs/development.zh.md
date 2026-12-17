# 开发流程

[English](development.md) | 中文

使用 Node.js 22.19 或更新版本和根[包清单](../package.json)指定的 pnpm 版本。遵循[锁文件](../pnpm-lock.yaml)。启动开发实例前，将 `MINI_HARNESS_HOME` 指向空的测试目录。不要用日常 Home 试验存储格式或迁移。

```sh
pnpm install --frozen-lockfile
pnpm run build
node dist/bin/mini-harness.js web --no-open
```

## 验证

下列前两项检查无需构建产品。按[文档规则](AGENTS.zh.md)审阅双语改动，再按[测试归属](code-style/testing.zh.md)选择其他检查。

```sh
pnpm run doc-sync
pnpm run check:i18n
pnpm run format:check
pnpm run typecheck
pnpm run build
pnpm run test:node
pnpm exec playwright install chromium --only-shell
pnpm run pack:verify
pnpm run test:examples
pnpm run test:playwright
```

构建后用 `node --test dist/packages/tasks/tests/runtime.test.js` 定向检查编译产物。`pnpm test`、`pnpm run check:deps`、`pnpm run test:browser` 和 `pnpm run pack:check` 各自包含一次构建。`pnpm run format` 负责格式化源码，不能确认译文。

## 发行物

TypeScript 输出 Node ESM 和声明。组装过程将每个工作区导出投影到单一安装包，并改写导入和模块增补。例如 `@mini-harness/conversation-stream` 变成 `@catyugu/mini-harness/conversation-stream`。解析使用 [Profile](profiles.zh.md) 规定的声明环境，不搜索文件系统。

一次 Vite 构建消费浏览器激活导出和浏览器条件。Web 应用把 HTML 模板作为资源发布，把引导程序作为浏览器模块发布。纯浏览器导出没有 Node 目标。独立插件自行运行 TypeScript 和 Vite 构建。多工作区发行物可以复用 `@catyugu/mini-harness/package-assembly`。参见[打包](plugins.zh.md)。

最终清单写入后，组装过程在 `dist/docs/reference/` 索引公开声明和配对文档。不要提交生成的导航。`npm pack ./dist` 创建普通发行包。验证会将该包安装到独立使用方，并与另一份移动模块、声明及浏览器资源且只改写清单的安装比较导航。重定位安装还会以本地模型夹具运行 Web 和 Headless。示例套件额外构建、打包、安装、调用并卸载四个[示例工程](../examples/README.zh.md)；普通 Node 和浏览器套件不执行此流程。

## 持续集成与发布

[持续集成](../.github/workflows/ci.yml)先检查格式和两项语言规则，再启动各平台任务。[自动格式化](../.github/workflows/autofix.yml)只处理符合条件的同仓库 PR 当时的头提交，不能确认翻译。管理员应在 `main` 要求通过 `format`。细粒度 `FORMAT_AUTOFIX_TOKEN` 允许写回；派生仓库和主线推送只检查。不得覆盖并发推送。

只有仓库所有者可在版本合入且主线 CI 通过后打标签。[发布流程](../.github/workflows/release.yml)核对版本和祖先关系，验证安装包，暂存到 npm，再创建带已验证包的 GitHub Release 草稿。将 `npm-release` 限制为 `v*` 标签，优先使用仅可暂存且不能绕过双因素认证的 `NPM_STAGE_TOKEN`。预发布用 `alpha`、`beta` 或 `rc`；稳定版用 `latest`。在 npm 用双因素认证批准后，等包可用再审阅和发布草稿。仅暂存不会正式发布任何一方。
