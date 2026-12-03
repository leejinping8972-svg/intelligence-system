# 概念任务关键词管理

`server_concept_tasks_list` 返回 `{tasks:[{batch,markets}],revision}`，合并或改名后立即使用权威别名归一化并去重，不等待下一轮物化汇总。`server_submit.input.conceptTask` 指定已有可见任务；服务端解析别名，并在任务登记持有批次设置行锁时再次检查可见性。任务被移除时拒绝接收，失败回滚研究队列，避免并发提交恢复已删除任务。手工新建同名任务仍沿用既有有意恢复规则。

`server_concept_seed_match {keywords:string[]}` 返回 `{keywords,existingKeywords}`。匹配范围为整个真实关键词库，包含所有市场，不使用浏览器当前页或旧的10000条快照上限；身份复用已有 `keywordIdentity`，包含NFKC、大小写、空白、连字符及已知计数名词单复数归一化。AI建议、手工编辑及提交前均可调用；接收任务时重新过滤，响应 `filteredKeywords`，全部重复时拒绝任务并提示通过概念编辑关联已有词。无模糊语义或中文译名推断。

`server_concept_task_keywords {batch,search?,page?,pageSize?}` 返回全库分页 `rows,total,page,pageSize`、该概念全部 `selectedKeywords` 及 `revision`。搜索名称、中文、种子、任务和市场；分页不截断已关联名单。`server_concept_task_update` 在原有 `{batch,target,expectedRevision}` 上增加 `addKeywordIds`、`removeKeywordIds` 差量，和名称一起原子保存。管理员权限、版本冲突和已删关键词校验保留。

关联覆盖存入既有 `settings:collection-batches.keywordMembership`，按关键词ID关联，不改写关键词原始批次，不删除关键词或其商品、广告、独立站资料。一个词可以关联多个概念；移除覆盖在迟到来源写入、重新汇总及进程重启后仍有效。保存时在原 `workspace-reads` 锁和事务内刷新成员与统计，关联入口立即生效。合并概念保留各来源及已有目标的可见关键词并集；某概念的移除不会抹去另一概念的有效关联，单独移除且无其他关联的词仍保持移除。

新接收的扩词任务带内部 `filterExistingKeywords` 标记，执行中还会排除库中已有等价词，保存时再做权威库竞争检查，避免新任务覆盖已有词的任务归属。`keyword-expansion-identity.mjs` 按job、市场和规范化词生成稳定UUID；词已写入而阶段检查点尚未保存时，恢复可重用自己的记录及已缓存来源响应，同任务可保留多个市场。所有关键词保存路径在既有 `workspace_documents` 内按规范化身份持文档行锁，写入前重查等价词，防止其他任务在不同市场或不同单复数写法下抢先写入后被覆盖。模型准备在锁外执行。旧任务不自动扩展新筛选语义，不取消、重放原任务、外部请求账本或检查点。

无schema、数据迁移、依赖清单或启动写入变更。去重/全库选择当前按权威库读取，库非常大时可能比分页读模型更慢；没有另建失效风险更高的非权威索引。相关专项使用PGlite和合成来源，无正式数据库、正式任务执行或付费调用。
