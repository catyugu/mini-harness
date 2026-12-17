# React 视图

[English](react.md) | 中文

Cordis 管理服务和资源。渲染器管理组合、本地化、订阅和实例生命周期。业务视图只接收数据、选择器钩子和操作，不得通过属性、闭包或代理获得 Context、服务、配置表单或共享存储。

## 注册

直接调用 `miniSlots.register({ name, inject, locale, store, children }, View)` 注册。声明属于其他所有者时使用 `miniSlots.inject(name, effect)`。分开所有者数据、子插槽渲染、工厂渲染、存储和业务注入。被动源用 `hooks`，按地址选择的源用 `keyedHooks`。显式提供会话或条目 ID。通过 `t`、`text` 和 `formatError` 本地化。

使用具名组件、自动 JSX 和来自 `react` 的钩子。只有渲染器拥有 `createRoot` 和通用的 `useSyncExternalStore` 订阅。通过 `renderSlot` 组合子项，不跨插件传递业务组件或 `ReactNode` 属性。不要创建第二个根、传送门或订阅适配器，也不要在容器间移动 React 管理的节点。使用原生弹出层和对话框。

## 状态与副作用

- 渲染、注入和模型构造保持纯净。无条件调用钩子。通过注入的选择器读取最小稳定快照。由回调执行命令，不让副作用监听标志来触发命令。远程数据在端点校验，不靠泛型断言。
- `source(address)` 是被动源。提交后才启动副作用，最后一个订阅者离开时释放工作。作用域会话使用 `miniSessions.source(sessionId)`，不要借用其他视图的 `miniSelection.current`。领域命令可以比发起它的视图存活更久。
- 草稿和展开状态留在局部。不要复制已接受的共享状态。语言变化或无关配置编辑不得改变稳定键或重置草稿。副作用负责挂接和清理局部控件。使用匹配实际生命周期的信号。

保留历史中未改变的前缀，合并流式发布时不丢失有序增量。不要逐词元重建历史，也不要把渲染次数存成领域状态。记忆化只能节约测量过的开销，不能决定正确性。参见[界面插槽](../../packages/client/ui-slots/README.zh.md)、[设置](../../packages/settings/README.zh.md)和[界面设计](ui-design.zh.md)。
