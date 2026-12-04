# 概念监控任务管理

新扩词研究由 `server_submit` 接收时，在同一事务写入研究队列与 `settings:concept-monitor-tasks`。看板读取已有任务汇总和该登记文档，先合并、筛选、排序再分页；没有采集结果的研究立即出现，数量为0、采集时间为空，默认按提交时间参与排序。补齐现有关键词任务不新增登记。统计仍由原后台汇总生成，HTTP不扫描来源或研究历史、不触发采集。

管理员接口：

- `server_concept_task_update`：`{batch, target, expectedRevision, addKeywordIds?, removeKeywordIds?}`，修改任务名称及关键词关联，名称不超过100字。已有目标名称及历史别名冲突时拒绝，用户可改用合并。关键词选择、持久增删及全库去重见 `CONCEPT-KEYWORD-MANAGEMENT.md`。
- `server_concept_task_delete`：`{batch, expectedRevision}`，从看板持久移除任务；保留原关键词、广告、独立站、商品、任务、请求账本及检查点，不取消或重放已接受的研究。

两个接口返回 `{batch, revision}`，使用 `snapshot.batchRevision` 乐观并发保护和 `settings:collection-batches` 行锁串行变更。编辑仍取得原 `workspace-reads` 锁，改名更新持久汇总名称并复制成员筛选键；沿用 `settings:collection-batches` 的权威别名，旧任务后续输出仍汇入新名称。源资料和旧任务输入不改写。

删除只在同一事务更新任务登记中的隐藏状态及设置修订/操作历史，不获取后台索引锁，不修改派生汇总、成员键或索引版本标记，也不触发重建。看板在每次读取时将当前登记叠加到已发布汇总，因此索引更新期间仍可移除，所有市场立即隐藏；后续后台汇总和进程重启不会恢复该任务。陈旧修订、无权限或写入失败仍拒绝并回滚；与其他任务元数据变更争用设置行锁时仍需等待。有意提交同名新研究会重新显示，传输重试复用旧任务则保持删除状态。

MySQL 初始化设置行时采用不改值的 `ON DUPLICATE KEY UPDATE`，直接取得排他锁，避免并发操作由重复插入共享锁升级造成死锁。注册及管理统一按设置行→任务登记行的顺序加锁，登记使用当前读，防止研究提交事务的旧快照覆盖刚删除的任务状态。

无结果研究可参与现有后台合并。别名合并后的登记按同一名称、市场集合合并；被隐藏来源不会隐藏仍可见的合并目标。复用既有文档和汇总表，无schema或迁移变更。

专项：`node --test --test-concurrency=1 server/concept-monitor-tasks.test.mjs server/concept-monitor.test.mjs server/collection-batches.test.mjs server/keyword-submit.test.mjs`，使用PGlite合成数据，无正式资料、来源调用或模型调用。
