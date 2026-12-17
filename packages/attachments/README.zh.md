# 附件

[English](README.md) | 中文

这些包可以独立使用或替换，本目录不提供统一导出，也不负责启动插件。通用的[文件上传](../files/file-upload/README.zh.md)只管传输，不读取草稿或会话。

- [attachments](attachments/README.zh.md): 定义写入、发布和读取已验证原件的存储契约。
- [attachment-local](attachment-local/README.zh.md): 以内容寻址的方式在文件系统发布原件，相同字节只保存一次。
- [attachment-references](attachment-references/README.zh.md): 描述消息引用的附件身份，构造受授权检查的下载引用。
- [attachment-input](attachment-input/README.zh.md): 验证可编辑草稿，在消息被接受时交付其中的附件引用。
- [attachment-history](attachment-history/README.zh.md): 从已提交的消息引用提供下载、模型输入和历史展示。
- [attachment-card](attachment-card/README.zh.md): 显示待提交和已提交文件，不持有草稿或消息状态。
