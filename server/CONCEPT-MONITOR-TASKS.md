# 概念监控任务管理

新扩词研究由 `server_submit` 接收时，在同一事务写入研究队列与 `settings:concept-monitor-tasks`。看板读取已有任务汇总和该登记文档，先合并、筛选、排序再分页；没有采集结果的研究立即出现，数量为0、采集时间为空，默认按提交时间参与排序。补齐现有关键词任务不新增登记。统计仍由原后台汇总生成，HTTP不扫描来源或研究历史、不触发采集。

管理员接口：

- `server_concept_task_update`：`{batch, target, expectedRevision, addKeywordIds?, removeKeywordIds?}`，修改任务名称及关键词关联，名称不超过100字。已有目标名称及历史别名冲突时拒绝，用户可改用合并。关键词选择、持久增删及全库去重见 `CONCEPT-KEYWORD-MANAGEMENT.md`。
- `server_concept_task_delete`：`{batch, expectedRevision}`，从看板持久移除任务；保留原关键词、广告、独立站、商品、任务、请求账本及检查点，不取消或重放已接受的研究。

两个接口返回 `{batch, revision}`，使用 `snapshot.batchRevision` 乐观并发保护和原 `workspace-reads` 锁串行变更。改名更新持久汇总名称并复制成员筛选键；沿用 `settings:collection-batches` 的权威别名，旧任务后续输出仍汇入新名称。源资料和旧任务输入不改写。删除状态在后台重新汇总及重启后保持；有意提交同名新研究会重新显示，传输重试复用旧任务则保持删除状态。

无结果研究可参与现有后台合并。别名合并后的登记按同一名称、市场集合合并；被隐藏来源不会隐藏仍可见的合并目标。复用既有文档和汇总表，无schema或迁移变更。

专项：`node --test --test-concurrency=1 server/concept-monitor-tasks.test.mjs server/concept-monitor.test.mjs server/collection-batches.test.mjs server/keyword-submit.test.mjs`，使用PGlite合成数据，无正式资料、来源调用或模型调用。
