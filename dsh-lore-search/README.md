# dsh-lore-search

按条目检索长期记忆。把记忆库里每一页按 `##` ~ `####` 标题切成条目（标题 + 摘要 + 正文），
先用关键词命中小条目，再按需取那一条的全文。

## 为什么

`cards.mjs` 是页级 BM25：页多了能告诉你「在哪一页」，但 `log.md`、`qq-inbox.md`
这种几百条的长页，翻进去等于整读。lore 把「哪一页」细化到「哪一节」。

## 工具

| 调用 | 作用 |
| --- | --- |
| `lore({ query: "零花钱 对账" })` | 命中条目：分数 / 文件:行号 / 标题 / 摘要 |
| `lore({ query: "...", n: 3 })` | 只要 3 条（上限 20） |
| `lore({ full: "log.md:360" })` | 取该条目正文 |
| `lore({ stats: true })` | 页数 / 条目数 / 索引大小 / 最大的几页 |
| `lore({ rebuild: true })` | 强制重建索引 |

索引缓存在 `<记忆库根>/tools/.cache/lore-index.json`，按 `size:mtime` 戳自动重建，
所以平时不用管它。

## 打分

- 标题含词 **+6**，摘要含词 **+3**
- 都不含时按 bigram 覆盖率 ×2（够像才算）
- 一个词都没原样出现、且 bigram 覆盖 < 0.6 → 判 0（压噪声）
- `inbox/` 流水页 ×0.55；`Session N` 这类通用小标题改用摘要首句并 ×0.85

## 配置

`cordis.patch.yml` 里的三项都可选：

```yaml
root: ""        # 留空自动找 <工作目录>/.memory → ~/.memory
topN: 5
minScore: 1.5
```

## 安装

```bash
# 1. 链接到 profile 的插件目录
New-Item -ItemType Junction -Path ~/.dsh/plugins/dsh-lore-search -Target E:/记忆/咕嘎插件/_publish/dsh-lore-search

# 2. profile package.json 里加依赖与 bundle（bundles 数组插一条 dsh-lore）

# 3. 装前模拟（尤其是 --call，能抓到查询期才炸的错误）
node tools/simulate-local-plugin.mjs E:/记忆/咕嘎插件/dsh-lore --call '{"query":"零花钱"}'
```

改完代码要重启 DSH 才生效（宿主只在启动时加载插件模块）。
