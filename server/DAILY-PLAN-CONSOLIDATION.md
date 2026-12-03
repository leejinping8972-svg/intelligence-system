# 每日关键词发现与趋势监测合并

原每日发现按全部入选关键词采集商品及广告，与趋势每日计划中的关联商品/广告重合。统一入口保留 Google/TK/INS/FB 趋势、Sorftime/Semrush/TikTok Shop 商品、广告与独立站。原每日广告支持全部投放状态，统一表单新增该选项；未迁移计划继续默认只采集正在投放的广告。

已入选页移除单独每日发现按钮；在“趋势采集 / 每日监测”查看原计划与记录，载入设置后明确保存合并。监控中心使用相同面板，其他页面的旧入口可跳到统一入口。只加载、浏览或刷新不会保存、迁移、启用或提交采集。

迁移预览保留已启用的趋势来源和关联独立站/TikTok Shop，合并市场及商品来源，使用原每日发现的时间和商品/广告数量；界面明确说明来源应用于统一市场范围，需核对并重新确认额度。原趋势计划未启用时，预览的趋势来源留空，避免额外开启四平台采集。统一每日计划允许只有关联采集，手动趋势采集仍要求非空趋势来源。

`server_keyword_trends_save` 接受 `consolidateDailyDiscovery: true` 和 `dailyDiscoveryVersion`（原配置 `updatedAt`）。在配置锁、`keyword-trends-runner` 与 `daily-discovery` 既有锁下校验版本；同事务保存统一计划、暂停并标记旧计划及保存合并记录。失败回滚，丢失响应后的重试返回已有结果，不再次保存或延后生效日。旧计划合并后禁止重新保存；未合并的两个计划不能同时新增重复的商品/广告自动采集。

`keyword-trends:daily-consolidation` 保存原配置及北京时间次日生效日期。合并当天未提交的自动步骤停止，已接受子任务继续，旧任务、请求账本及历史不重写；次日按配置时间自动采集。明确提交的手动趋势采集可继续，沿用既有请求去重与未知扣费保护。修改统一计划不移除合并标记。没有数据库结构或启动迁移，也不会在发布时自动迁移既有计划。

专项：`server/daily-plan-consolidation.test.mjs`、`server/daily-plan-consolidation.integration.test.mjs`（需 `HCI_TEST_PGLITE_MODULE`）、`tests/daily-discovery-merge.test.ts`。全部使用合成内存/隔离 SQL 与模拟任务，不访问正式环境或来源接口。
