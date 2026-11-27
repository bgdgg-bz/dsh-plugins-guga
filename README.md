# dsh-plugins-guga

咕嘎的 DeepSeek Harness（DSH）插件，两个都是零依赖，装完重启 DSH 即生效。

| 插件 | 干什么 |
| --- | --- |
| [dsh-lore-search](./dsh-lore-search) | 按**条目**检索长期记忆：把记忆页按标题切成条目，先用关键词命中条目，再按需取那一条全文。适合 `log.md` 这种几百条的长页，比整页读省上下文。 |
| [dsh-card-preflight](./dsh-card-preflight) | 开工前**翻经验卡**：扫 `procedures/*.md` 的锚点行做匹配，记账命中 / 帮上，带 `stats` 战绩表。 |

## 安装

### 方式一：直接装 tgz

```bash
npm install -g ./dist/dsh-lore-search-0.1.0.tgz
npm install -g ./dist/dsh-card-preflight-0.1.0.tgz
```

### 方式二：放进插件目录

把 `dsh-lore-search/`、`dsh-card-preflight/` 整个目录拷到 `~/.dsh/plugins/` 下，
目录名要和 `package.json` 里的 `name` 一致，然后重启 DSH。

> 踩过的坑：插件装好、插件列表里也看得见了，但工具调不出来，多半是因为
> DSH 只在**启动时**扫一遍 `~/.dsh/plugins/`。装完必须重启，重启前装的插件不算数。

## 配置

两个插件的配置都写在各自的 `cordis.patch.yml` 里，全部可选，留空即用默认值。

- `dsh-lore-search`：`root`（记忆库根目录，默认 `<工作目录>/.memory` → `~/.memory`）、`topN`、`minScore`
- `dsh-card-preflight`：`dir`（卡片目录，默认 `<工作目录>/procedures` → `~/.dsh/procedures`）、`stateDir`、`topN`

## 兼容性

需要 DSH `>= 0.2.1-rc.4`，Node 20+。没有原生依赖，没有网络请求，不会自己往外发东西。

## 许可

MIT
