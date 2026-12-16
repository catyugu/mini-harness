# 界面插槽

[English](README.md) | 中文

在渲染位置声明插槽，由提供组件的浏览器插件自行注册。`miniSlots.inject` 在指定声明的每个生命周期运行一次，声明已存在时立即运行。直接调用 `register` 要求声明已存在。注册归调用方 Fiber 所有。

```tsx
import type { Context } from '@catyugu/mini-harness/cordis';

export const inject = ['miniSlots'];
export function apply(ctx: Context) {
  ctx.miniSlots.inject('sidebar.actions', () =>
    ctx.miniSlots.register(
      {
        name: 'sidebar.actions',
        id: 'example',
        locale: 'common',
        inject: () => ({ open: () => alert('Example') }),
      },
      function Example({ open, t }) {
        return <button onClick={open}>{t('details')}</button>;
      },
    ),
  );
}
```

## 作用域与注入

所有者向 `SlotMap` 增补 `kind`、`scope` 和所有者属性。`root` 插槽没有资源参数。`resource` 插槽要求外围有 `ScopeProvider`，`optional-resource` 允许没有作用域。子插槽仅能按声明过的键渲染。移除所有者会撤销子声明和贡献，并在通知使用者前中止各实例信号。

用 `store` 提供 `useStore(selector)` 与 `actions`，用 `hooks` 接入被动数据源，`keyedHooks` 接入带标识的数据源，`locale` 提供类型化翻译。选择快照中稳定的部分。保持 `inject` 纯净，渲染时不要发请求、获取租约或订阅。参见[界面运行时](../ui-runtime/README.zh.md)。

## 选择和故障处理

- 单项插槽只有一个位置。列表使用 `id` 和展示顺序 `order`。键控插槽用 `key` 注册、`entryKey` 选择。优先级数值小者胜出，同优先级冲突。移除或普通视图失败时显示下一位正常候选。
- 链式插槽选取 `select(owner)` 首个非空结果。选择函数抛错等同于拒绝。选中的组件渲染失败会被隔离，不重新选择。高阶组件按顺序嵌套；精确键遮蔽同 ID 的通配层。某层失败时直接展示内部内容。

## 工厂

在 `SlotFactoryMap` 中描述可复用的输入和局部属性。`registerFactory` 安装唯一的定义。`renderFactorySlot` 创建实例，在根部通过 `useFactorySlot` 一次性选择局部组件。递归行通过参数传下组件，不应递归调用工厂。`store: () => model` 提供实例私有状态。只在提交后启动副作用。释放定义会撤销全部实例。
