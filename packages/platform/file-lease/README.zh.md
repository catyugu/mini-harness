# file-lease

[English](README.md) | 中文

协调多个 Host 进程对本地文件系统资源的访问。临界段结束即释放租约，不替换锁文件，也不跨网络等待持有租约。

- Host：`@catyugu/mini-harness/file-lease` (`tryLease`, `acquireLease`)。
