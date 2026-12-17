# mini-harness 核心准则

[English](README.md) | 中文

移植自 [DSH Core Guidelines](https://github.com/deepseek-ai/deepseek-harness/tree/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/core-guidelines)，遵循 [MIT 许可证](LICENSE)。保留规则编号；G.3 要求修复存量违规，不记录豁免。DSH 专用示例用于说明原始设计，实际实现使用 mini-harness 对应契约。外部链接指向固定的上游参考，而非本地已实现机制。

## 概述

编写 mini-harness 代码的规则，风格沿用 [C++ Core Guidelines](https://isocpp.github.io/CppCoreGuidelines/CppCoreGuidelines)。每条规则有一个稳定编号，以及 [G.1](general.zh.md#g1) 规定的各个部分。

## 分组

- [G：通用](general.zh.md)
  - [G.1：每条规则都按标准格式编写](general.zh.md#g1)
  - [G.2：避免在公共接口参数中使用回调](general.zh.md#g2)
  - [G.3：新增规则如果能用脚本检查，同时加上门禁](general.zh.md#g3)
  - [G.4：只存储状态，用函数或方法计算派生值](general.zh.md#g4)
  - [G.5：不要嵌套条件表达式，操作数保持字面量级别](general.zh.md#g5)
  - [G.6：不在基础设施中实现特定业务的诉求](general.zh.md#g6)
  - [G.7：在集成处将外部数据转换为领域类型](general.zh.md#g7)
  - [G.8：让类型无法表示无效状态](general.zh.md#g8)
- [F：前端](frontend.zh.md)
  - [F.1：布局和动画优先用 CSS 与浏览器机制，不用 JS 实时标定](frontend.zh.md#f1)
- [B：后端](backend.zh.md)
  - [B.1：用生命周期事件驱动插件工作，而不是用轮询 Agent 状态的循环](backend.zh.md#b1)
  - [B.2：通过注册表注册独立条目，不要把它们列在单个插件的配置中](backend.zh.md#b2)
- [D：数据交换](data-exchange.zh.md)
- [P：提示词](prompt.zh.md)
  - [P.1：把工具说明写进它的 schema 描述，不要写进系统提示词段落](prompt.zh.md#p1)
- [P：包规范](packages.zh.md)
  - [P.1：一个包只承担一项职责](packages.zh.md#p1)
  - [P.2：第一方代码只发布四种标准入口](packages.zh.md#p2)
  - [P.3：给可独立替换的能力独立包身份](packages.zh.md#p3)
  - [P.4：每份身份和状态只设一个所有者](packages.zh.md#p4)
  - [P.5：跨包只导入已声明的公开地址](packages.zh.md#p5)
  - [P.6：让实现依赖契约](packages.zh.md#p6)
  - [P.7：保持共享代码和客户端独立于 Host 实现](packages.zh.md#p7)
  - [P.8：不要将不相关辅助函数塞进可导入的工具箱](packages.zh.md#p8)
  - [P.9：不要转发其他包的导出](packages.zh.md#p9)
  - [P.10：明确真实生命周期依赖](packages.zh.md#p10)
  - [P.11：每种能力只使用一套注册机制](packages.zh.md#p11)
  - [P.12：删除仅中转调用的中间层](packages.zh.md#p12)
  - [P.13：将单一消费者的实现细节私有化](packages.zh.md#p13)
  - [P.14：让激活成为显式操作](packages.zh.md#p14)
  - [P.15：拆包时保持能力和环境边界](packages.zh.md#p15)
  - [P.16：让发行能力可以在安装版中发现](packages.zh.md#p16)
- [T：类型规范](types.zh.md)
  - [T.1：在所属能力旁定义公开类型](types.zh.md#t1)
  - [T.2：每个公开类型只发布到一个规范地址](types.zh.md#t2)
  - [T.3：使用 types 条件而不是类型子路径](types.zh.md#t3)
  - [T.4：不得重新导出其他所有者的类型](types.zh.md#t4)
  - [T.5：类型边也必须遵守环境边界](types.zh.md#t5)
  - [T.6：公开签名不得泄漏实现细节](types.zh.md#t6)
  - [T.7：纯类型包必须有独立领域语义](types.zh.md#t7)
  - [T.8：能从运行时 Schema 推导类型时就不要重复声明](types.zh.md#t8)
  - [T.9：显式标记仅类型依赖](types.zh.md#t9)
  - [T.10：不要为绕开依赖而复制类型](types.zh.md#t10)

## 地位与范围

本准则之于 mini-harness，相当于 C++ Core Guidelines 之于 C++：它是本仓库关于“如何写代码”的编码标准，与代码实现什么功能无关。

一条规则若在代码实现其他功能时依然适用，就属于本准则。例如关于接口、类型、错误、资源所有权、并发、状态、组件结构和数据格式的规则。

业务领域规则不属于本准则。规定某个功能、子系统或产品决策必须如何运作的规则，放在拥有这条规则的文档里：包 README、[子系统页面](../README.zh.md#系统参考)或 [Agent Note](https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/.agents/notes/README.zh.md)。针对某类产物已知缺陷的审查规则见[防御性模式](https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/defensive-patterns/README.zh.md)。

## 引言

以 skill（技能）为代表的自由格式说明往往把原则描述得过于高层和抽象，读者无法据此判断具体变更该怎么做。本准则采用 C++ Core Guidelines 的格式，让每条原则成为可操作的规则：[G.1](general.zh.md#g1) 要求每条规则给出原因、反例或示例以及检查方式，并为替代方案和例外定义可选标题。

开始写代码之前，先阅读[通用](general.zh.md)规则以及变更涉及的每个方面对应的分组，并在编写时遵守它们。

完成变更之前，对照本准则的每条规则审查该变更新增或修改的代码。修复每处违规，或在变更中说明该规则为何不适用。仅依靠审查的规则不要求迁移未改动的代码；可自动检查的规则适用于整个仓库（[G.3](general.zh.md#g3)）。

按编号引用规则，例如“违反 G.2”。同样需要阅读所修改产物对应的[防御性模式](https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/defensive-patterns/README.zh.md)。
